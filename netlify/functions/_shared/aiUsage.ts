import { createHash } from "node:crypto";
import { supabaseRest } from "./supabase";

/*
 * Rate limits and usage logging shared by every function that calls Claude (plan-agent, trip-chat).
 * Each call is checked against per-device and per-IP limits before it reaches Claude, and logged
 * with its token use and cost in the ai_usage table (supabase/migrations).
 */

export type NetlifyEvent = {
  httpMethod: string;
  headers: Record<string, string | undefined>;
  body: string | null;
};

export type NetlifyResponse = { statusCode: number; headers: Record<string, string>; body: string };

// Calls per rolling window. One cold city costs ~30 calls (12 POI batches, 8 activity types, 8 tip
// sections, a few translations), so the hourly device limit leaves room for a multi-city trip
// while still stopping a script. A household or office shares one IP, hence the higher IP limits.
// Each can be overridden with a Netlify environment variable without a deploy of new code.
export const LIMITS = {
  deviceHour: envInt("AI_LIMIT_DEVICE_HOUR", 150),
  deviceDay: envInt("AI_LIMIT_DEVICE_DAY", 400),
  ipHour: envInt("AI_LIMIT_IP_HOUR", 300),
  ipDay: envInt("AI_LIMIT_IP_DAY", 1000),
};

function envInt(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function json(statusCode: number, body: unknown, origin?: string): NetlifyResponse {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return { statusCode, headers, body: JSON.stringify(body) };
}

export function header(event: NetlifyEvent, name: string): string {
  return event.headers[name] || event.headers[name.toLowerCase()] || "";
}

// Device ids are "dev-" + a UUID (see getDeviceId in src/lib/device.ts). Devices that first opened
// the app before that have an older "dev-" + base-36 id, kept so they don't lose their guest trips;
// both are accepted. Anything else is treated as no device, so only the IP limit applies to it.
export const DEVICE_ID_PATTERN = /^dev-[0-9a-z-]{8,64}$/i;

export function deviceIdFrom(event: NetlifyEvent): string | null {
  const id = header(event, "x-device-id");
  return DEVICE_ID_PATTERN.test(id) ? id : null;
}

// The raw IP is never stored: only a salted hash, enough to count calls from the same address.
export function ipHashFrom(event: NetlifyEvent): string | null {
  const ip = header(event, "x-nf-client-connection-ip") || header(event, "client-ip");
  if (!ip) return null;
  const salt = process.env.AI_IP_SALT || "battuta-ai-usage";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

type Counts = { device_hour: number; device_day: number; ip_hour: number; ip_day: number };

/**
 * Returns a refusal reason when over a limit, otherwise null. Fails open (logs and allows) if the
 * usage table can't be read, so a database hiccup or a deploy that lands before its migration
 * doesn't take planning down with it.
 */
export async function overLimit(deviceId: string | null, ipHash: string | null): Promise<string | null> {
  try {
    const res = await supabaseRest("rpc/ai_usage_counts", { body: { p_device_id: deviceId, p_ip_hash: ipHash }, timeoutMs: 3000 });
    if (!res) {
      console.warn("[ai] Supabase not configured; rate limits are off");
      return null;
    }
    if (!res.ok) {
      console.warn("[ai] rate-limit check failed", res.status, (await res.text()).slice(0, 200));
      return null;
    }
    const c = (await res.json()) as Counts;
    if (deviceId && c.device_hour >= LIMITS.deviceHour) return "device_hour";
    if (deviceId && c.device_day >= LIMITS.deviceDay) return "device_day";
    if (ipHash && c.ip_hour >= LIMITS.ipHour) return "ip_hour";
    if (ipHash && c.ip_day >= LIMITS.ipDay) return "ip_day";
    return null;
  } catch (err) {
    console.warn("[ai] rate-limit check error", err instanceof Error ? err.message : err);
    return null;
  }
}

export type UsageRow = {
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

export async function logUsage(row: UsageRow): Promise<void> {
  try {
    const res = await supabaseRest("ai_usage", { body: row, prefer: "return=minimal", timeoutMs: 3000 });
    if (res && !res.ok) console.warn("[ai] usage log failed", res.status, (await res.text()).slice(0, 200));
  } catch (err) {
    console.warn("[ai] usage log error", err instanceof Error ? err.message : err);
  }
}
