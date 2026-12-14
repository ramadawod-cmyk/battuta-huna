import { supabaseRest } from "./supabase";

/*
 * Background jobs (generation_jobs table): a request starts one and returns its id at once, a
 * Netlify background function does the work, and the app checks the job's status until it ends.
 * Only these server functions read or write the table.
 */

export type JobKind = "city_sites";
export type JobStatus = "pending" | "running" | "completed" | "failed";
export type Job = {
  id: string;
  kind: JobKind;
  subject: string;
  input: Record<string, unknown>;
  status: JobStatus;
  progress: string | null;
  result: unknown;
  error: string | null;
  device_id: string | null;
  ip_hash: string | null;
  created_at: string;
  started_at: string | null;
};

export const JOB_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A background function runs for at most 15 minutes; a job still open after this died with it.
const STALE_AFTER_MS = 16 * 60_000;

const enc = encodeURIComponent;

async function rows(res: Response | null, what: string): Promise<Job[]> {
  if (!res) throw new Error("Supabase is not configured");
  if (!res.ok) throw new Error(`${what} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as Job[];
}

export async function getJob(id: string): Promise<Job | null> {
  const found = await rows(await supabaseRest(`generation_jobs?id=eq.${enc(id)}&select=*`, { method: "GET" }), "Reading a job");
  return found[0] ?? null;
}

/** The open job for this subject, if any. A job open longer than a background run can last is closed as failed. */
export async function activeJob(kind: JobKind, subject: string): Promise<Job | null> {
  const found = await rows(
    await supabaseRest(`generation_jobs?kind=eq.${kind}&subject=eq.${enc(subject)}&status=in.(pending,running)&select=*`, { method: "GET" }),
    "Reading open jobs",
  );
  const job = found[0];
  if (!job) return null;
  if (Date.now() - new Date(job.created_at).getTime() > STALE_AFTER_MS) {
    await updateJob(job.id, { status: "failed", error: "Timed out", finished_at: new Date().toISOString() });
    return null;
  }
  return job;
}

/** Jobs started in the last hour by this device or network. */
export async function jobsStartedLastHour(deviceId: string | null, ipHash: string | null): Promise<{ device: number; ip: number }> {
  const since = new Date(Date.now() - 60 * 60_000).toISOString();
  const count = async (column: string, value: string | null) => {
    if (!value) return 0;
    const res = await supabaseRest(`generation_jobs?${column}=eq.${enc(value)}&created_at=gte.${enc(since)}&select=id`, { method: "GET" });
    return res?.ok ? ((await res.json()) as unknown[]).length : 0;
  };
  const [device, ip] = await Promise.all([count("device_id", deviceId), count("ip_hash", ipHash)]);
  return { device, ip };
}

/**
 * Creates a job, or returns the subject's open one: two travellers planning the same new city at
 * once share one job (a unique index allows one open job per subject).
 */
export async function createJob(job: Pick<Job, "kind" | "subject" | "input" | "device_id" | "ip_hash">): Promise<{ job: Job; created: boolean }> {
  const existing = await activeJob(job.kind, job.subject);
  if (existing) return { job: existing, created: false };
  const res = await supabaseRest("generation_jobs", { body: job, prefer: "return=representation" });
  if (res && res.status === 409) {
    const raced = await activeJob(job.kind, job.subject);
    if (raced) return { job: raced, created: false };
  }
  const [created] = await rows(res, "Creating a job");
  return { job: created, created: true };
}

/** Moves a pending job to running. Null when it isn't pending (already claimed, or unknown). */
export async function claimJob(id: string): Promise<Job | null> {
  const found = await rows(
    await supabaseRest(`generation_jobs?id=eq.${enc(id)}&status=eq.pending`, {
      method: "PATCH",
      body: { status: "running", started_at: new Date().toISOString(), progress: "Starting" },
      prefer: "return=representation",
    }),
    "Claiming a job",
  );
  return found[0] ?? null;
}

export async function updateJob(id: string, patch: Record<string, unknown>): Promise<void> {
  try {
    const res = await supabaseRest(`generation_jobs?id=eq.${enc(id)}`, { method: "PATCH", body: patch, prefer: "return=minimal" });
    if (res && !res.ok) console.warn("[jobs] update failed", res.status, (await res.text()).slice(0, 200));
  } catch (err) {
    console.warn("[jobs] update error", err instanceof Error ? err.message : err);
  }
}

/** What the app sees of a job: no device or network details. */
export function publicJob(job: Job) {
  return { id: job.id, status: job.status, progress: job.progress, result: job.result, error: job.error };
}
