import Anthropic from "@anthropic-ai/sdk";
import { withErrorReporting } from "./_shared/errors";
import { logUsage, type NetlifyEvent } from "./_shared/aiUsage";
import { JOB_ID_PATTERN, claimJob, updateJob, type Job } from "./_shared/jobs";
import { supabaseRest } from "./_shared/supabase";
import { CITY_PLACES_MAX_TOKENS, CITY_PLACES_MODEL, buildCityPlacesRequest, costUsd, type TokenUsage } from "../../src/lib/ai/tasks";
import {
  LOOKUP_BATCH_SIZE,
  TEXT_SEARCH_FIELDS,
  TEXT_SEARCH_URL,
  applyLookups,
  parseTextSearch,
  textSearchBody,
  type BatchResult,
  type LookupResult,
} from "../../src/lib/googlePlacesApi";
import { nearTheCity, newPlacesOnly } from "../../src/lib/placeMatching";
import { buildSiteRow, cleanGeneratedPois, extractJsonArray } from "../../src/lib/poiRows";
import type { Site } from "../../src/lib/types";

/*
 * The worker for a city_sites job (started by city-places.ts). A Netlify background function: the
 * caller gets 202 at once, and this runs for up to 15 minutes. That room lets one AI call write the
 * city's whole place list, so no place comes back twice under two names, as it did when the list
 * came from 12 small parallel calls that each had to finish inside 10 seconds. Then, as before:
 * drop places far from the city or already known, check the rest on Google (real coordinates,
 * nothing invented or closed), save, and mark the city as generated.
 */

const COLD_START_COUNT = 30;
const MIN_TOP_UP_COUNT = 12;
const GOOGLE_CONCURRENCY = 6;
const GOOGLE_TIMEOUT_MS = 6000;
const GOOGLE_PRICE_USD = 0.032;

const enc = encodeURIComponent;

type CityInput = { cityId: string; city: string; countryId: string; country: string };

async function rest(path: string, init: Parameters<typeof supabaseRest>[1], what: string): Promise<Response> {
  const res = await supabaseRest(path, { timeoutMs: 15_000, ...init });
  if (!res) throw new Error("Supabase is not configured");
  if (!res.ok) throw new Error(`${what} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res;
}

async function generate(input: CityInput, existing: Site[], job: Job): Promise<unknown[]> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("AI is not configured on the server");
  const client = new Anthropic({ apiKey, timeout: 5 * 60_000, maxRetries: 1 });
  const count = existing.length ? Math.max(MIN_TOP_UP_COUNT, COLD_START_COUNT - existing.length) : COLD_START_COUNT;
  const request = buildCityPlacesRequest({ city: input.city, country: input.country, count, avoid: existing.map((s) => s.name) });
  const started = Date.now();
  const base = { device_id: job.device_id, ip_hash: job.ip_hash, trip_id: null, task: "cityPlaces", model: CITY_PLACES_MODEL };
  try {
    const message = await client.messages
      .stream({ model: CITY_PLACES_MODEL, max_tokens: CITY_PLACES_MAX_TOKENS, system: request.system, messages: request.messages })
      .finalMessage();
    const usage = message.usage as TokenUsage;
    await logUsage({
      ...base,
      input_tokens: usage.input_tokens,
      output_tokens: usage.output_tokens,
      cache_read_tokens: usage.cache_read_input_tokens || 0,
      cache_write_tokens: usage.cache_creation_input_tokens || 0,
      cost_usd: costUsd(CITY_PLACES_MODEL, usage),
      duration_ms: Date.now() - started,
      status: "ok",
    });
    if (message.stop_reason === "max_tokens") console.warn("[city-places-background] answer cut off", { city: input.cityId });
    const text = message.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");
    return extractJsonArray(text);
  } catch (err) {
    await logUsage({ ...base, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0, duration_ms: Date.now() - started, status: "error" });
    throw err;
  }
}

/** Google's answer for each row, in batches of LOOKUP_BATCH_SIZE as applyLookups reads them; null without a key. */
async function lookUpOnGoogle(rows: Site[], input: CityInput, job: Job): Promise<BatchResult[] | null> {
  const key = process.env.GOOGLE_PLACES_KEY;
  if (!key || rows.length === 0) return null;
  const started = Date.now();
  const results: (LookupResult | { error: true })[] = new Array(rows.length);
  let next = 0;
  let failures = 0;
  async function worker() {
    while (next < rows.length) {
      const i = next++;
      try {
        const res = await fetch(TEXT_SEARCH_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key!, "X-Goog-FieldMask": TEXT_SEARCH_FIELDS },
          body: JSON.stringify(textSearchBody(rows[i], input.city, input.country)),
          signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`Google Places ${res.status}`);
        results[i] = parseTextSearch(await res.json());
      } catch (err) {
        failures++;
        console.warn("[city-places-background] lookup", err instanceof Error ? err.message : err);
        results[i] = { error: true };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(GOOGLE_CONCURRENCY, rows.length) }, worker));
  await logUsage({
    device_id: job.device_id,
    ip_hash: job.ip_hash,
    trip_id: null,
    task: "placesLookup",
    model: "google-places-text-search",
    input_tokens: rows.length,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cost_usd: rows.length * GOOGLE_PRICE_USD,
    duration_ms: Date.now() - started,
    status: failures === rows.length ? "error" : "ok",
  });
  const batches: BatchResult[] = [];
  for (let i = 0; i < rows.length; i += LOOKUP_BATCH_SIZE) batches.push(results.slice(i, i + LOOKUP_BATCH_SIZE));
  return batches;
}

// What each step kept, so a short list shows where places were lost.
type CitySitesResult = { added: number; total: number; generated: number; distinct: number; nearCity: number; onGoogle: number };

async function runCitySites(job: Job): Promise<CitySitesResult> {
  const input = job.input as CityInput;
  const existing = (await (await rest(`sites?city_id=eq.${enc(input.cityId)}&select=*`, { method: "GET" }, "Reading places")).json()) as Site[];

  if (input.countryId) {
    await rest("countries", { body: { id: input.countryId, name: input.country }, prefer: "resolution=merge-duplicates,return=minimal" }, "Saving the country");
  }
  await rest(
    "cities",
    { body: { id: input.cityId, name: input.city, country_id: input.countryId || null }, prefer: "resolution=merge-duplicates,return=minimal" },
    "Saving the city",
  );

  await updateJob(job.id, { progress: "Finding places" });
  const raw = await generate(input, existing, job);
  const rows = cleanGeneratedPois(raw, existing).map((poi) => buildSiteRow(input.cityId, input.city, poi) as Site);
  // Google lookups cost money, so they only run on places that survive the AI-coordinate checks;
  // the distance check runs again on Google's coordinates, which can show a place is elsewhere.
  const candidates = newPlacesOnly(nearTheCity(rows, existing), existing);

  await updateJob(job.id, { progress: "Checking places on the map" });
  const lookups = await lookUpOnGoogle(candidates, input, job);
  const known = new Set(existing.map((s) => s.google_place_id).filter((id): id is string => !!id));
  const located = lookups ? applyLookups(candidates, lookups, known) : candidates;
  const newSites = nearTheCity(located, existing);

  await updateJob(job.id, { progress: "Saving places" });
  if (newSites.length > 0) await rest("sites", { body: newSites, prefer: "resolution=merge-duplicates,return=minimal" }, "Saving places");
  if (existing.length + newSites.length === 0) throw new Error("Couldn't generate any points of interest for this city.");
  await rest(`cities?id=eq.${enc(input.cityId)}`, { method: "PATCH", body: { sites_generated_at: new Date().toISOString() }, prefer: "return=minimal" }, "Marking the city");
  return {
    added: newSites.length,
    total: existing.length + newSites.length,
    generated: raw.length,
    distinct: rows.length,
    nearCity: candidates.length,
    onGoogle: located.length,
  };
}

const handle = async (event: NetlifyEvent): Promise<void> => {
  let jobId = "";
  try {
    jobId = String((JSON.parse(event.body || "{}") as { jobId?: unknown }).jobId || "");
  } catch {
    return;
  }
  if (!JOB_ID_PATTERN.test(jobId)) return;
  // Only a pending job is taken, so calling this again (or from elsewhere) can't repeat paid work.
  const job = await claimJob(jobId).catch((err) => {
    console.error("[city-places-background] claim", err instanceof Error ? err.message : err);
    return null;
  });
  if (!job) return;
  const started = Date.now();
  try {
    const result = job.kind === "city_sites" ? await runCitySites(job) : null;
    if (!result) throw new Error(`Unknown job kind: ${job.kind}`);
    await updateJob(job.id, { status: "completed", progress: "Done", result, finished_at: new Date().toISOString() });
    console.log("[city-places-background] done", { city: job.subject, ...result, ms: Date.now() - started });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[city-places-background] failed", { city: job.subject, message });
    await updateJob(job.id, { status: "failed", error: message.slice(0, 500), finished_at: new Date().toISOString() });
  }
};

// Errors and 5xx answers go to Sentry when SENTRY_DSN is set (_shared/errors.ts).
export const handler = withErrorReporting("city-places-background", handle);
