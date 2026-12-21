import { deviceIdFrom, header, ipHashFrom, json, type NetlifyEvent, type NetlifyResponse } from "./_shared/aiUsage";
import { reportServerError, withErrorReporting } from "./_shared/errors";
import { waitlistEmail } from "./_shared/emails";
import { sendEmail } from "./_shared/mailer";
import { unsubscribeSecret, unsubscribeUrl } from "./_shared/unsubscribe";
import { isAllowedOrigin } from "./_shared/origins";
import { supabaseRest } from "./_shared/supabase";
import { WAITLIST_COUNTRIES, isInviteCode, normalizeEmail } from "../../src/lib/beta";

/*
 * M7 beta: one function for the three small actions the beta needs.
 *   { action: "joinWaitlist", email, country?, language?, source?, campaign? } -> { ok: true }
 *   { action: "checkInvite", code }   -> { valid, reason? }: lets this device past the coming-soon page
 *   { action: "sendFeedback", context, tripId?, rating?, comment?, language? } -> { ok: true }
 *   { action: "sendFeedback", context: "place_problem", cityId, siteName, reason, comment? } -> { ok: true }
 * Tables: supabase/migrations/20261219000000_beta_launch.sql. Invites are created by hand for now.
 * A new waitlist sign-up gets the "You're on the list" email (M9, _shared/emails.ts).
 */

const enc = encodeURIComponent;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMITS = { waitlistPerHour: 10, feedbackPerHour: 20 };

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}
const language = (value: unknown) => (value === "ar" ? "ar" : value === "en" ? "en" : null);
const slug = (value: unknown) => {
  const s = text(value, 60);
  return s && /^[a-z0-9_.-]+$/.test(s) ? s : null;
};

async function rows<T>(path: string): Promise<T[]> {
  const res = await supabaseRest(path, { method: "GET" });
  if (!res || !res.ok) throw new Error(`Reading ${path.split("?")[0]} failed: ${res?.status}`);
  return (await res.json()) as T[];
}

/** Rows this network added to a table in the last hour (to stop a script filling it). */
async function addedLastHour(table: string, ipHash: string | null): Promise<number> {
  if (!ipHash) return 0;
  const since = new Date(Date.now() - 60 * 60_000).toISOString();
  return (await rows(`${table}?ip_hash=eq.${ipHash}&created_at=gte.${enc(since)}&select=id`)).length;
}

async function joinWaitlist(body: Record<string, unknown>, event: NetlifyEvent): Promise<NetlifyResponse> {
  const email = normalizeEmail(body.email);
  if (!email) return json(400, { error: "Enter a valid email", code: "invalid_email" });
  const ipHash = ipHashFrom(event);
  if ((await addedLastHour("waitlist", ipHash)) >= LIMITS.waitlistPerHour) return json(429, { error: "Too many sign-ups", code: "rate_limited" });
  const country = typeof body.country === "string" && (WAITLIST_COUNTRIES as readonly string[]).includes(body.country) ? body.country : null;
  const res = await supabaseRest("waitlist", {
    body: {
      email,
      country,
      language: language(body.language),
      source: slug(body.source),
      campaign: slug(body.campaign),
      device_id: deviceIdFrom(event),
      ip_hash: ipHash,
    },
    prefer: "return=minimal",
  });
  // Already on the list (409, the unique email index) answers the same as a new sign-up, so the
  // form can't be used to find out who signed up.
  if (!res || (!res.ok && res.status !== 409)) throw new Error(`Saving a sign-up failed: ${res?.status}`);
  // "You're on the list" goes to new sign-ups only, so the form can't be used to send it again and again.
  if (res.ok) await sendWaitlistEmail(email, language(body.language) ?? "en");
  return json(200, { ok: true });
}

/** A failed email doesn't fail the sign-up: the address is saved, and the error goes to Sentry. */
export async function sendWaitlistEmail(email: string, lang: "en" | "ar"): Promise<void> {
  try {
    const site = (process.env.URL || "https://battutahuna.com").replace(/\/$/, "");
    const link = unsubscribeUrl(site, email, "updates", lang, unsubscribeSecret());
    await sendEmail({
      to: email,
      email: waitlistEmail({ language: lang, assets: `${site}/email`, unsubscribeUrl: link }),
      tags: { type: "waitlist", language: lang },
      list: "updates",
      unsubscribeUrl: link,
    });
  } catch (err) {
    await reportServerError("beta", err, { step: "waitlist_email" });
  }
}

type Invite = { code: string; max_devices: number | null; expires_at: string | null; revoked_at: string | null };

async function checkInvite(body: Record<string, unknown>, event: NetlifyEvent): Promise<NetlifyResponse> {
  const code = body.code;
  const deviceId = deviceIdFrom(event);
  if (!isInviteCode(code) || !deviceId) return json(200, { valid: false, reason: "invalid" });
  const [invite] = await rows<Invite>(`beta_invites?code=eq.${enc(code)}&select=code,max_devices,expires_at,revoked_at`);
  if (!invite || invite.revoked_at) return json(200, { valid: false, reason: "invalid" });
  if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) return json(200, { valid: false, reason: "expired" });

  const devices = await rows<{ device_id: string }>(`beta_invite_devices?code=eq.${enc(code)}&select=device_id`);
  if (devices.some((d) => d.device_id === deviceId)) return json(200, { valid: true });
  if (invite.max_devices !== null && devices.length >= invite.max_devices) return json(200, { valid: false, reason: "used" });
  const res = await supabaseRest("beta_invite_devices", {
    body: { code, device_id: deviceId },
    prefer: "resolution=ignore-duplicates,return=minimal",
  });
  if (!res || !res.ok) throw new Error(`Saving an invite use failed: ${res?.status}`);
  return json(200, { valid: true });
}

const PLACE_PROBLEMS = ["closed", "wrong_location", "duplicate", "wrong_info", "other"];

async function sendFeedback(body: Record<string, unknown>, event: NetlifyEvent): Promise<NetlifyResponse> {
  const context = body.context === "trip_built" || body.context === "place_problem" ? body.context : "general";
  const rating = Number.isInteger(body.rating) && (body.rating as number) >= 1 && (body.rating as number) <= 5 ? body.rating : null;
  const comment = text(body.comment, 1000);
  // A report about a place (M6): which place, and what's wrong with it.
  const place =
    context === "place_problem"
      ? { city_id: text(body.cityId, 100), site_name: text(body.siteName, 200), reason: PLACE_PROBLEMS.includes(body.reason as string) ? (body.reason as string) : null }
      : {};
  if (context === "place_problem" ? !place.city_id || !place.site_name || !place.reason : rating === null && !comment) {
    return json(400, { error: "Nothing to send" });
  }
  const ipHash = ipHashFrom(event);
  if ((await addedLastHour("feedback", ipHash)) >= LIMITS.feedbackPerHour) return json(429, { error: "Too much feedback", code: "rate_limited" });
  const tripId = typeof body.tripId === "string" && UUID.test(body.tripId) ? body.tripId : null;
  const res = await supabaseRest("feedback", {
    body: { context, trip_id: tripId, rating, comment, ...place, language: language(body.language), device_id: deviceIdFrom(event), ip_hash: ipHash },
    prefer: "return=minimal",
  });
  if (!res || !res.ok) throw new Error(`Saving feedback failed: ${res?.status}`);
  return json(200, { ok: true });
}

const handle = async (event: NetlifyEvent): Promise<NetlifyResponse> => {
  if (!isAllowedOrigin(header(event, "origin"))) return json(403, { error: "Origin not allowed" });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
  if ((event.body || "").length > 4000) return json(413, { error: "Request too large" });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(event.body || "");
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }
  try {
    if (body.action === "joinWaitlist") return await joinWaitlist(body, event);
    if (body.action === "checkInvite") return await checkInvite(body, event);
    if (body.action === "sendFeedback") return await sendFeedback(body, event);
    return json(400, { error: "Unknown action" });
  } catch (err) {
    console.error("[beta]", body.action, err instanceof Error ? err.message : err);
    return json(500, { error: "Something went wrong" });
  }
};

// Errors and 5xx answers go to Sentry when SENTRY_DSN is set (_shared/errors.ts).
export const handler = withErrorReporting("beta", handle);
