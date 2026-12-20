import { createHmac, timingSafeEqual } from "node:crypto";
import { json, header, type NetlifyEvent, type NetlifyResponse } from "./_shared/aiUsage";
import { withErrorReporting } from "./_shared/errors";
import { supabaseRest } from "./_shared/supabase";
import { SUPPORT_EMAIL, signInEmail, type EmailLanguage } from "./_shared/emails";

/*
 * Supabase's Send Email hook (M8). Instead of sending sign-in emails itself, Supabase posts them
 * here and we send them through Resend, in the traveller's site language:
 *   1. the language saved on the account (auth-proxy's sendOtp saves the site language there just
 *      before asking for the code; Supabase saves it on a new account),
 *   2. else the profile's language (from the last sign-in),
 *   3. else English.
 * Requests are signed (Standard Webhooks); anything unsigned or older than 5 minutes is refused.
 *
 * Settings (Netlify, per site): RESEND_API_KEY, SEND_EMAIL_HOOK_SECRET (the "v1,whsec_..." secret
 * Supabase shows for the hook), EMAIL_FROM (optional, default "Battuta Huna <support@...>").
 * Supabase: Authentication -> Hooks -> Send Email -> HTTPS, https://<site>/.netlify/functions/send-email
 */

const MAX_AGE_SECONDS = 5 * 60;

type HookPayload = {
  user: { id: string; email: string; user_metadata?: { language?: string } };
  email_data: { token: string; token_hash: string; redirect_to: string; email_action_type: string };
};

/** Standard Webhooks check: HMAC-SHA256 of "id.timestamp.body" with the base64 secret. */
export function verifySignature(
  secret: string,
  { id, timestamp, signature, body }: { id: string; timestamp: string; signature: string; body: string },
  now = Date.now(),
): boolean {
  if (!secret || !id || !timestamp || !signature) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(now / 1000 - seconds) > MAX_AGE_SECONDS) return false;
  const key = Buffer.from(secret.replace(/^v1,/, "").replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  // The header can hold several space-separated "v1,<base64>" signatures (during a secret change).
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export function pickLanguage(accountLanguage: unknown, profileLanguage: unknown): EmailLanguage {
  for (const value of [accountLanguage, profileLanguage]) if (value === "ar" || value === "en") return value;
  return "en";
}

/** The link in the email: Supabase checks it, then sends the browser on to `redirect_to`. */
export function signInLink(supabaseUrl: string, data: HookPayload["email_data"]): string {
  const params = new URLSearchParams({ token: data.token_hash, type: data.email_action_type, redirect_to: data.redirect_to });
  return `${supabaseUrl.replace(/\/$/, "")}/auth/v1/verify?${params}`;
}

async function profileLanguage(userId: string): Promise<string | null> {
  try {
    const res = await supabaseRest(`profiles?user_id=eq.${encodeURIComponent(userId)}&select=language`, { method: "GET", timeoutMs: 1500 });
    if (!res || !res.ok) return null;
    const [row] = (await res.json()) as { language: string | null }[];
    return row?.language ?? null;
  } catch {
    return null; // Supabase waits 5 seconds for this hook: better the account's language than no email.
  }
}

// Supabase shows the message from an error answer; it only needs a status and a short reason.
const failure = (status: number, message: string) => json(status, { error: { http_code: status, message } });

async function handle(event: NetlifyEvent & { isBase64Encoded?: boolean }): Promise<NetlifyResponse> {
  if (event.httpMethod !== "POST") return failure(405, "POST only");
  const body = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body || "";

  const secret = process.env.SEND_EMAIL_HOOK_SECRET || "";
  const signed = verifySignature(secret, {
    id: header(event, "webhook-id"),
    timestamp: header(event, "webhook-timestamp"),
    signature: header(event, "webhook-signature"),
    body,
  });
  if (!signed) return failure(401, "Bad signature");

  const apiKey = process.env.RESEND_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  if (!apiKey || !supabaseUrl) throw new Error("send-email: RESEND_API_KEY or SUPABASE_URL is not set");

  const payload = JSON.parse(body) as HookPayload;
  const { user, email_data: data } = payload;
  if (!user?.email || !data?.token) return failure(400, "Missing email or code");

  const accountLanguage = user.user_metadata?.language;
  const language = pickLanguage(accountLanguage, accountLanguage ? null : await profileLanguage(user.id));
  // Every Supabase email we use (sign-up, sign-in) is a code plus a link. Other kinds (password
  // reset, email change) aren't used by the app; they would get the same email.
  // Netlify sets URL to the site's own address, so staging emails use staging's copy of the images.
  const assets = process.env.URL ? `${process.env.URL.replace(/\/$/, "")}/email` : undefined;
  const email = signInEmail({ code: data.token, link: signInLink(supabaseUrl, data), language, assets });

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM || `Battuta Huna <${SUPPORT_EMAIL}>`,
      to: [user.email],
      subject: email.subject,
      html: email.html,
      text: email.text,
      tags: [{ name: "type", value: "sign_in" }, { name: "language", value: language }],
    }),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) {
    // Resend's error names the problem (unverified domain, bad key); it carries no personal data.
    const reason = await res.text().catch(() => "");
    throw new Error(`send-email: Resend answered ${res.status} ${reason.slice(0, 200)}`);
  }
  return json(200, {});
}

export const handler = withErrorReporting("send-email", handle);
