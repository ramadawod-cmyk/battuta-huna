import { deviceIdFrom, header, ipHashFrom, json, type NetlifyEvent, type NetlifyResponse } from "./_shared/aiUsage";
import { withErrorReporting } from "./_shared/errors";
import { JOB_ID_PATTERN, activeJob, createJob, getJob, jobsStartedLastHour, publicJob, updateJob } from "./_shared/jobs";
import { isAllowedOrigin } from "./_shared/origins";
import { supabaseRest } from "./_shared/supabase";

/*
 * Starts generating a city's places as a background job, and reports on it.
 *   POST {cityId, city, countryId, country} -> the job ({id, status, ...}), straight away.
 *   GET ?jobId=...                          -> the job's status; the app asks every few seconds.
 * The work runs in city-places-background.ts, which has 15 minutes instead of 10 seconds, so
 * the whole place list comes from one AI call (src/lib/generationJobs.ts is the app's side).
 */

const SLUG = /^[a-z0-9-]{1,100}$/;
// New cities one device / one network may start an hour: each costs an AI call and Google lookups.
const LIMITS = { device: envInt("CITY_JOBS_DEVICE_HOUR", 6), ip: envInt("CITY_JOBS_IP_HOUR", 20) };
// A city with this many places that has had its generation pass needs no job.
const ENOUGH_SITES = 24;

function envInt(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Whether the city already has its places, so nothing needs generating. */
async function alreadyGenerated(cityId: string): Promise<boolean> {
  const [cityRes, sitesRes] = await Promise.all([
    supabaseRest(`cities?id=eq.${cityId}&select=sites_generated_at`, { method: "GET" }),
    supabaseRest(`sites?city_id=eq.${cityId}&select=id`, { method: "GET" }),
  ]);
  const generated = cityRes?.ok ? Boolean(((await cityRes.json()) as { sites_generated_at: string | null }[])[0]?.sites_generated_at) : false;
  const count = sitesRes?.ok ? ((await sitesRes.json()) as unknown[]).length : 0;
  return count >= ENOUGH_SITES || (generated && count > 0);
}

/** Starts the background function on this same deploy. It answers 202 at once and works on. */
async function startWorker(event: NetlifyEvent, jobId: string): Promise<boolean> {
  const host = header(event, "host");
  const base = (process.env.DEPLOY_URL || (host ? `https://${host}` : process.env.URL || "")).replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/.netlify/functions/city-places-background`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId }),
      signal: AbortSignal.timeout(5000),
    });
    return res.status === 202 || res.ok;
  } catch (err) {
    console.error("[city-places] starting the worker failed", err instanceof Error ? err.message : err);
    return false;
  }
}

const handle = async (event: NetlifyEvent & { queryStringParameters?: Record<string, string | undefined> }): Promise<NetlifyResponse> => {
  if (event.httpMethod === "GET") {
    // Status only: a job holds a city's public place list, nothing private.
    const jobId = event.queryStringParameters?.jobId || "";
    if (!JOB_ID_PATTERN.test(jobId)) return json(400, { error: "Invalid job id" });
    const job = await getJob(jobId);
    return job ? json(200, publicJob(job)) : json(404, { error: "Job not found" });
  }

  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
  if (!isAllowedOrigin(header(event, "origin"))) return json(403, { error: "Origin not allowed" });
  if ((event.body || "").length > 2000) return json(413, { error: "Request too large" });

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(event.body || "");
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }
  const input = {
    cityId: text(parsed.cityId, 100),
    city: text(parsed.city, 120),
    countryId: text(parsed.countryId, 100),
    country: text(parsed.country, 120),
  };
  if (!SLUG.test(input.cityId) || !input.city) return json(400, { error: "Missing city" });
  if (input.countryId && !SLUG.test(input.countryId)) return json(400, { error: "Invalid country" });

  try {
    if (await alreadyGenerated(input.cityId)) return json(200, { id: null, status: "completed", result: { added: 0 } });

    const deviceId = deviceIdFrom(event);
    const ipHash = ipHashFrom(event);
    const { job, created } = await (async () => {
      // Joining a job already running for this city costs nothing, so it isn't limited.
      const open = await activeJob("city_sites", input.cityId);
      if (open) return { job: open, created: false };
      const started = await jobsStartedLastHour(deviceId, ipHash);
      if ((deviceId && started.device >= LIMITS.device) || (ipHash && started.ip >= LIMITS.ip)) return { job: null, created: false };
      return createJob({ kind: "city_sites", subject: input.cityId, input, device_id: deviceId, ip_hash: ipHash });
    })();
    if (!job) return json(429, { error: "Too many new cities this hour", code: "rate_limited" });

    if (created && !(await startWorker(event, job.id))) {
      await updateJob(job.id, { status: "failed", error: "Couldn't start", finished_at: new Date().toISOString() });
      return json(502, { error: "Couldn't start generating places" });
    }
    return json(202, publicJob(job));
  } catch (err) {
    console.error("[city-places]", err instanceof Error ? err.message : err);
    return json(500, { error: "Couldn't start generating places" });
  }
};

// Errors and 5xx answers go to Sentry when SENTRY_DSN is set (_shared/errors.ts).
export const handler = withErrorReporting("city-places", handle);
