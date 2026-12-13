import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { AI_TASKS, TaskInputError, costUsd, isAiTaskName, type TaskSpec, type TokenUsage } from "../../src/lib/ai/tasks";

/*
 * The app's only route to Claude. The browser names a task from src/lib/ai/tasks.ts and sends that
 * task's structured input; the prompt, model and output cap are chosen here, so the endpoint can't
 * be used as a general-purpose Claude proxy. Every call is rate-limited per device and per IP and
 * logged with its token use and cost in the ai_usage table (supabase/migrations).
 *
 * The Origin allowlist and body size cap stay as a first, cheap filter: browsers always send Origin
 * on a cross-site POST, so they stop other websites; a script can fake Origin, which is what the
 * task registry and the rate limits are for.
 */

type NetlifyEvent = {
  httpMethod: string;
  headers: Record<string, string | undefined>;
  body: string | null;
};

type NetlifyResponse = { statusCode: number; headers: Record<string, string>; body: string };

const DEFAULT_ORIGINS = ["https://battutahuna.com", "https://www.battutahuna.com", "https://staging.battutahuna.com"];
const MAX_BODY_BYTES = 200 * 1024;

// Calls per rolling window. One cold city costs ~30 calls (12 POI batches, 8 activity types, 8 tip
// sections, a few translations), so the hourly device limit leaves room for a multi-city trip
// while still stopping a script. A household or office shares one IP, hence the higher IP limits.
// Each can be overridden with a Netlify environment variable without a deploy of new code.
const LIMITS = {
  deviceHour: envInt("AI_LIMIT_DEVICE_HOUR", 150),
  deviceDay: envInt("AI_LIMIT_DEVICE_DAY", 400),
  ipHour: envInt("AI_LIMIT_IP_HOUR", 300),
  ipDay: envInt("AI_LIMIT_IP_DAY", 1000),
};

function envInt(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function json(statusCode: number, body: unknown, origin?: string): NetlifyResponse {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return { statusCode, headers, body: JSON.stringify(body) };
}

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  const allowed = new Set(DEFAULT_ORIGINS);
  // Netlify sets these to this deploy's own URLs (production, branch deploy, deploy preview).
  for (const key of ["URL", "DEPLOY_PRIME_URL", "DEPLOY_URL"]) {
    const value = process.env[key];
    if (value) allowed.add(value.replace(/\/$/, ""));
  }
  for (const o of (process.env.ALLOWED_ORIGINS || "").split(",")) {
    if (o.trim()) allowed.add(o.trim().replace(/\/$/, ""));
  }
  return allowed.has(origin);
}

function header(event: NetlifyEvent, name: string): string {
  return event.headers[name] || event.headers[name.toLowerCase()] || "";
}

// Device ids are "dev-" + a UUID (see getDeviceId in src/lib/api.ts). Anything else is treated as
// no device, so only the IP limit applies to it.
function deviceIdFrom(event: NetlifyEvent): string | null {
  const id = header(event, "x-device-id");
  return /^dev-[0-9a-f-]{36}$/i.test(id) ? id : null;
}

// The raw IP is never stored: only a salted hash, enough to count calls from the same address.
function ipHashFrom(event: NetlifyEvent): string | null {
  const ip = header(event, "x-nf-client-connection-ip") || header(event, "client-ip");
  if (!ip) return null;
  const salt = process.env.AI_IP_SALT || "battuta-ai-usage";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

// --- Supabase (service role, REST) ---------------------------------------------------------------

function supabaseConfig(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url: url.replace(/\/$/, ""), key } : null;
}

async function supabase(path: string, body: unknown, prefer?: string): Promise<Response | null> {
  const config = supabaseConfig();
  if (!config) return null;
  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: config.key };
  // Same rule as supabase-proxy.js: legacy keys are JWTs and also go in Authorization; new-style
  // `sb_secret_...` keys must only be sent as apikey (Supabase rejects them as a Bearer token).
  if (config.key.startsWith("eyJ")) headers.Authorization = `Bearer ${config.key}`;
  if (prefer) headers.Prefer = prefer;
  return fetch(`${config.url}/rest/v1/${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(3000),
  });
}

type Counts = { device_hour: number; device_day: number; ip_hour: number; ip_day: number };

/**
 * Returns a refusal reason when over a limit, otherwise null. Fails open (logs and allows) if the
 * usage table can't be read, so a database hiccup or a deploy that lands before its migration
 * doesn't take planning down with it.
 */
async function overLimit(deviceId: string | null, ipHash: string | null): Promise<string | null> {
  try {
    const res = await supabase("rpc/ai_usage_counts", { p_device_id: deviceId, p_ip_hash: ipHash });
    if (!res) {
      console.warn("[plan-agent] Supabase not configured; rate limits are off");
      return null;
    }
    if (!res.ok) {
      console.warn("[plan-agent] rate-limit check failed", res.status, (await res.text()).slice(0, 200));
      return null;
    }
    const c = (await res.json()) as Counts;
    if (deviceId && c.device_hour >= LIMITS.deviceHour) return "device_hour";
    if (deviceId && c.device_day >= LIMITS.deviceDay) return "device_day";
    if (ipHash && c.ip_hour >= LIMITS.ipHour) return "ip_hour";
    if (ipHash && c.ip_day >= LIMITS.ipDay) return "ip_day";
    return null;
  } catch (err) {
    console.warn("[plan-agent] rate-limit check error", err instanceof Error ? err.message : err);
    return null;
  }
}

type UsageRow = {
  device_id: string | null;
  ip_hash: string | null;
  trip_id: string | null;
  task: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
  duration_ms: number;
  status: "ok" | "error";
};

async function logUsage(row: UsageRow): Promise<void> {
  try {
    const res = await supabase("ai_usage", row, "return=minimal");
    if (res && !res.ok) console.warn("[plan-agent] usage log failed", res.status, (await res.text()).slice(0, 200));
  } catch (err) {
    console.warn("[plan-agent] usage log error", err instanceof Error ? err.message : err);
  }
}

// --- Handler -------------------------------------------------------------------------------------

let client: Anthropic | null = null;

export const handler = async (event: NetlifyEvent): Promise<NetlifyResponse> => {
  const origin = header(event, "origin");
  if (!isAllowedOrigin(origin)) return json(403, { error: "Origin not allowed" });
  if ((event.body || "").length > MAX_BODY_BYTES) return json(413, { error: "Request too large" });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });

  let parsed: { task?: unknown; input?: unknown; tripId?: unknown };
  try {
    parsed = JSON.parse(event.body || "");
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }

  if (!isAiTaskName(parsed.task)) return json(400, { error: "Unknown task" });
  const taskName = parsed.task;
  const spec: TaskSpec = AI_TASKS[taskName];
  const input = parsed.input && typeof parsed.input === "object" && !Array.isArray(parsed.input) ? parsed.input : {};

  let request;
  try {
    request = spec.build(input as Record<string, unknown>, new Date());
  } catch (err) {
    if (err instanceof TaskInputError) return json(400, { error: `Invalid input for ${taskName}: ${err.message}` });
    throw err;
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return json(500, { error: "AI is not configured on the server" });

  const deviceId = deviceIdFrom(event);
  const ipHash = ipHashFrom(event);
  const limited = await overLimit(deviceId, ipHash);
  if (limited) {
    console.warn("[plan-agent] rate limited", { task: taskName, limit: limited });
    return json(429, { error: "Too many requests", code: "rate_limited", limit: limited }, origin);
  }

  const tripId = typeof parsed.tripId === "string" && parsed.tripId.length <= 64 ? parsed.tripId : null;
  const started = Date.now();
  const baseRow = { device_id: deviceId, ip_hash: ipHash, trip_id: tripId, task: taskName, model: spec.model };

  client ??= new Anthropic({ apiKey, timeout: 25_000, maxRetries: 0 });

  try {
    const message = await client.messages.create({
      model: spec.model,
      max_tokens: spec.maxTokens,
      // Cached so repeat calls of the same task (12 POI batches for one city, a chat's later turns)
      // read the prompt at a tenth of the price. Prompts under the model's minimum cacheable
      // length are simply not cached; that is harmless.
      system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
      messages: request.messages,
      ...(spec.effort ? { output_config: { effort: spec.effort } } : {}),
    });

    const usage = message.usage as TokenUsage;
    await logUsage({
      ...baseRow,
      input_tokens: usage.input_tokens,
      output_tokens: usage.output_tokens,
      cache_read_tokens: usage.cache_read_input_tokens || 0,
      cache_write_tokens: usage.cache_creation_input_tokens || 0,
      cost_usd: costUsd(spec.model, usage),
      duration_ms: Date.now() - started,
      status: "ok",
    });

    // Read text blocks by type: Haiku 5.5 can open with a thinking block.
    const text = message.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");
    if (!text) {
      console.warn("[plan-agent] empty reply", { task: taskName, stop_reason: message.stop_reason });
      return json(502, { error: "The AI returned no answer", stopReason: message.stop_reason }, origin);
    }
    return json(200, { text, stopReason: message.stop_reason }, origin);
  } catch (err) {
    await logUsage({
      ...baseRow,
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      cost_usd: 0,
      duration_ms: Date.now() - started,
      status: "error",
    });
    if (err instanceof Anthropic.RateLimitError || (err instanceof Anthropic.APIError && err.status === 529)) {
      return json(503, { error: "The AI is busy right now", code: "ai_busy" }, origin);
    }
    if (err instanceof Anthropic.APIError) {
      console.error("[plan-agent] Anthropic error", err.status, err.message);
      return json(502, { error: "AI request failed" }, origin);
    }
    console.error("[plan-agent] error", err instanceof Error ? err.message : err);
    return json(500, { error: "AI request failed" }, origin);
  }
};
