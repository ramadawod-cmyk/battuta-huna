import { SUPPORT_EMAIL, type Email } from "./emails";
import { supabaseRest } from "./supabase";
import type { EmailList } from "./unsubscribe";

/*
 * Sending through Resend (M9). Sign-in emails go to everyone who asks for a code; emails on a list
 * (trips, updates, offers) are skipped for addresses that unsubscribed from it, and carry the
 * one-click unsubscribe headers Gmail and Yahoo ask bulk senders for.
 * Settings (Netlify): RESEND_API_KEY, EMAIL_FROM (optional).
 */

const enc = encodeURIComponent;

/** Whether this address opted out of this list. A failed check counts as opted out: better no email than an unwanted one. */
export async function isUnsubscribed(email: string, list: EmailList): Promise<boolean> {
  try {
    const res = await supabaseRest(`email_unsubscribes?email=eq.${enc(email.trim().toLowerCase())}&list=eq.${list}&select=email`, {
      method: "GET",
      timeoutMs: 3000,
    });
    if (!res || !res.ok) return true;
    return ((await res.json()) as unknown[]).length > 0;
  } catch {
    return true;
  }
}

export type SendResult = { sent: true; id: string | null } | { sent: false; reason: "unsubscribed" };

export async function sendEmail({
  to,
  email,
  tags,
  list,
  unsubscribeUrl,
  timeoutMs = 4000,
}: {
  to: string;
  email: Email;
  tags: Record<string, string>;
  /** Leave out only for sign-in emails. */
  list?: EmailList;
  unsubscribeUrl?: string;
  timeoutMs?: number;
}): Promise<SendResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("mailer: RESEND_API_KEY is not set");
  if (list && (await isUnsubscribed(to, list))) return { sent: false, reason: "unsubscribed" };

  const headers: Record<string, string> = {};
  if (unsubscribeUrl) {
    headers["List-Unsubscribe"] = `<${unsubscribeUrl}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM || `Battuta Huna <${SUPPORT_EMAIL}>`,
      to: [to],
      subject: email.subject,
      html: email.html,
      text: email.text,
      ...(Object.keys(headers).length ? { headers } : {}),
      tags: Object.entries({ ...tags, ...(list ? { list } : {}) }).map(([name, value]) => ({ name, value })),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    // Resend's error names the problem (unverified domain, bad key); it carries no personal data.
    const reason = await res.text().catch(() => "");
    throw new Error(`mailer: Resend answered ${res.status} ${reason.slice(0, 200)}`);
  }
  const body = (await res.json().catch(() => ({}))) as { id?: string };
  return { sent: true, id: body.id ?? null };
}
