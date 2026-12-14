import { getDeviceId } from "./device";

/*
 * Long AI work runs on the server as a background job: the app starts it, gets a job id at once,
 * and checks every few seconds until it's done (netlify/functions/city-places.ts). No request has
 * to stay open for the whole run, so Netlify's 10-second limit no longer applies to the work.
 */

export type JobStatus = "pending" | "running" | "completed" | "failed";
export type JobState = { id: string | null; status: JobStatus; progress?: string | null; result?: unknown; error?: string | null };

const ENDPOINT = "/.netlify/functions/city-places";
const POLL_MS = 2500;
const MAX_WAIT_MS = 5 * 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(init: RequestInit & { query?: string }): Promise<JobState> {
  const res = await fetch(`${ENDPOINT}${init.query ?? ""}`, {
    ...init,
    headers: { "Content-Type": "application/json", "x-device-id": getDeviceId() },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(body?.error || `Request failed (${res.status})`), { status: res.status });
  return body as JobState;
}

/**
 * Generates a city's places (or tops them up) and resolves when they're saved. Two travellers
 * planning the same new city share one job. Rejects if the job fails or runs past five minutes.
 */
export async function generateCityPlaces(
  city: { cityId: string; city: string; countryId: string; country: string },
  onProgress?: (progress: string) => void,
): Promise<JobState> {
  let job = await call({ method: "POST", body: JSON.stringify(city) });
  const deadline = Date.now() + MAX_WAIT_MS;
  let failures = 0;
  while (job.status === "pending" || job.status === "running") {
    if (Date.now() > deadline) throw new Error("Generating places took too long");
    await sleep(POLL_MS);
    try {
      // Only the status is asked again: starting a new job here would pay for the work twice.
      job = await call({ method: "GET", query: `?jobId=${encodeURIComponent(job.id || "")}` });
      failures = 0;
    } catch (err) {
      if ((err as { status?: number }).status === 404 || ++failures >= 5) throw err;
    }
    if (job.progress) onProgress?.(job.progress);
  }
  if (job.status === "failed") throw new Error(job.error || "Generating places failed");
  return job;
}
