import { createHash } from "node:crypto";
import { withErrorReporting } from "./_shared/errors";
import { isAllowedOrigin } from "./_shared/origins";
import { supabaseRest } from "./_shared/supabase";
import { TEXT_SEARCH_FIELDS, TEXT_SEARCH_URL, parseTextSearch, textSearchBody, type LookupResult } from "../../src/lib/googlePlacesApi";

/*
 * Looks up AI-generated places on Google Places (Text Search) and returns each one's Google place
 * ID, real coordinates and whether it has closed for good, or null when Google has no such place.
 * Called while a city's places are generated (src/lib/googlePlaces.ts).
 *
 * Every lookup costs money past Google's free monthly allowance (Text Search Pro: $32 per 1,000),
 * so requests are capped at MAX_PLACES places, logged in ai_usage (task 'placesLookup', the count
 * in input_tokens) and limited per device and per IP per day.
 *
 * Needs GOOGLE_PLACES_KEY: a server key with only "Places API (New)" enabled. Without it the
 * function answers 503 places_unconfigured and the app keeps the AI's own coordinates.
 */

type NetlifyEvent = { httpMethod: string; headers: Record<string, string | undefined>; body: string | null };
type NetlifyResponse = { statusCode: number; headers: Record<string, string>; body: string };

const MAX_PLACES = 25;
const CONCURRENCY = 6;
const LOOKUP_TIMEOUT_MS = 6000;
const LIST_PRICE_USD = 0.032;

const LIMITS = {
  deviceDay: envInt("PLACES_LIMIT_DEVICE_DAY", 300),
  ipDay: envInt("PLACES_LIMIT_IP_DAY", 1000),
};

function envInt(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function json(statusCode: number, body: unknown): NetlifyResponse {
  return { statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function header(event: NetlifyEvent, name: string): string {
  return event.headers[name] || event.headers[name.toLowerCase()] || "";
}

function deviceIdFrom(event: NetlifyEvent): string | null {
  const id = header(event, "x-device-id");
  return /^dev-[0-9a-f-]{36}$/i.test(id) ? id : null;
}

function ipHashFrom(event: NetlifyEvent): string | null {
  const ip = header(event, "x-nf-client-connection-ip") || header(event, "client-ip");
  if (!ip) return null;
  const salt = process.env.AI_IP_SALT || "battuta-ai-usage";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function coord(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** True when this request would take the device or IP past its daily lookup limit. Fails open. */
async function overLimit(deviceId: string | null, ipHash: string | null, adding: number): Promise<boolean> {
  try {
    const res = await supabaseRest("rpc/places_lookup_counts", { body: { p_device_id: deviceId, p_ip_hash: ipHash } });
    if (!res?.ok) return false;
    const c = (await res.json()) as { device_day: number; ip_day: number };
    return (!!deviceId && c.device_day + adding > LIMITS.deviceDay) || (!!ipHash && c.ip_day + adding > LIMITS.ipDay);
  } catch {
    return false;
  }
}

async function logUsage(row: Record<string, unknown>): Promise<void> {
  try {
    await supabaseRest("ai_usage", { body: row, prefer: "return=minimal" });
  } catch (err) {
    console.warn("[places-lookup] usage log error", err instanceof Error ? err.message : err);
  }
}

async function lookUp(key: string, place: { name: string; lat: number | null; lng: number | null }, city: string, country: string): Promise<LookupResult> {
  const res = await fetch(TEXT_SEARCH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": TEXT_SEARCH_FIELDS },
    body: JSON.stringify(textSearchBody(place, city, country)),
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Google Places ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return parseTextSearch(await res.json());
}

const handle = async (event: NetlifyEvent): Promise<NetlifyResponse> => {
  if (!isAllowedOrigin(header(event, "origin"))) return json(403, { error: "Origin not allowed" });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
  if ((event.body || "").length > 20_000) return json(413, { error: "Request too large" });

  const key = process.env.GOOGLE_PLACES_KEY;
  if (!key) return json(503, { error: "Place lookup is not configured", code: "places_unconfigured" });

  let parsed: { city?: unknown; country?: unknown; places?: unknown };
  try {
    parsed = JSON.parse(event.body || "");
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }
  const city = text(parsed.city, 120);
  const country = text(parsed.country, 120);
  if (!city) return json(400, { error: "Missing city" });
  if (!Array.isArray(parsed.places) || parsed.places.length === 0 || parsed.places.length > MAX_PLACES) {
    return json(400, { error: `Send 1-${MAX_PLACES} places` });
  }
  const places = parsed.places.map((p) => {
    const item = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    return { name: text(item.name, 200), lat: coord(item.lat), lng: coord(item.lng) };
  });
  if (places.some((p) => !p.name)) return json(400, { error: "Every place needs a name" });

  const deviceId = deviceIdFrom(event);
  const ipHash = ipHashFrom(event);
  if (await overLimit(deviceId, ipHash, places.length)) {
    return json(429, { error: "Too many place lookups today", code: "rate_limited" });
  }

  const started = Date.now();
  // An error for one place (a timeout, say) is reported as an error, not as "not found": only a
  // definite no-result from Google may lead the app to drop a place.
  const results: (LookupResult | { error: true })[] = new Array(places.length);
  let next = 0;
  let failures = 0;
  async function worker() {
    while (next < places.length) {
      const i = next++;
      try {
        results[i] = await lookUp(key!, places[i], city, country);
      } catch (err) {
        failures++;
        console.warn("[places-lookup]", err instanceof Error ? err.message : err);
        results[i] = { error: true };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, places.length) }, worker));

  await logUsage({
    device_id: deviceId,
    ip_hash: ipHash,
    task: "placesLookup",
    model: "google-places-text-search",
    input_tokens: places.length,
    cost_usd: places.length * LIST_PRICE_USD,
    duration_ms: Date.now() - started,
    status: failures === places.length ? "error" : "ok",
  });

  if (failures === places.length) return json(502, { error: "Place lookup failed", code: "places_failed" });
  return json(200, { results });
};

// Errors and 5xx answers go to Sentry when SENTRY_DSN is set (_shared/errors.ts).
export const handler = withErrorReporting("places-lookup", handle);
