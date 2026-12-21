import { createHmac, timingSafeEqual } from "node:crypto";

/*
 * Unsubscribe links (M9). Every email other than sign-in belongs to a list, and its footer links to
 * /unsubscribe?t=<token>. The token names the address and the list and is signed, so a link can only
 * unsubscribe the address it was sent to. Opt-outs live in the email_unsubscribes table, by address,
 * so they cover waitlist people who have no account too.
 *
 * Signing key: UNSUBSCRIBE_SECRET when set, else one derived from the service role key (changing that
 * key makes old links stop working; the page then says to write to support).
 */

export const EMAIL_LISTS = ["trips", "updates", "offers"] as const;
export type EmailList = (typeof EMAIL_LISTS)[number];

export function isEmailList(value: unknown): value is EmailList {
  return typeof value === "string" && (EMAIL_LISTS as readonly string[]).includes(value);
}

export function unsubscribeSecret(): string {
  if (process.env.UNSUBSCRIBE_SECRET) return process.env.UNSUBSCRIBE_SECRET;
  const base = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) throw new Error("unsubscribe: no UNSUBSCRIBE_SECRET or SUPABASE_SERVICE_ROLE_KEY");
  return createHmac("sha256", base).update("battuta-unsubscribe-v1").digest("base64url");
}

const sign = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest("base64url");

export function unsubscribeToken(email: string, list: EmailList, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ e: email.trim().toLowerCase(), l: list })).toString("base64url");
  return `${payload}.${sign(secret, payload)}`;
}

/** The address and list a token names, or null when it is malformed or not signed by us. */
export function readUnsubscribeToken(token: string, secret: string): { email: string; list: EmailList } | null {
  const [payload, signature, extra] = (token || "").split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(secret, payload));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const { e, l } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof e !== "string" || !e.includes("@") || !isEmailList(l)) return null;
    return { email: e, list: l };
  } catch {
    return null;
  }
}

/** The footer link for one address and list, on the site that sends the email. */
export function unsubscribeUrl(siteUrl: string, email: string, list: EmailList, language: "en" | "ar", secret: string): string {
  const params = new URLSearchParams({ t: unsubscribeToken(email, list, secret), lang: language });
  return `${siteUrl.replace(/\/$/, "")}/unsubscribe?${params}`;
}
