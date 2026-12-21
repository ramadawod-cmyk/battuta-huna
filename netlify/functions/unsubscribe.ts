import en from "../../src/lib/i18n/en";
import ar from "../../src/lib/i18n/ar";
import { type NetlifyEvent, type NetlifyResponse } from "./_shared/aiUsage";
import { withErrorReporting } from "./_shared/errors";
import { SUPPORT_EMAIL } from "./_shared/emails";
import { supabaseRest } from "./_shared/supabase";
import { readUnsubscribeToken, unsubscribeSecret, type EmailList } from "./_shared/unsubscribe";

/*
 * The unsubscribe link in every email other than sign-in (M9), at /unsubscribe (netlify.toml).
 *   GET  ?t=<token>&lang=en|ar  -> a page asking to confirm (link checkers that open every link in an
 *                                  email can't unsubscribe anyone by opening it)
 *   POST, same address          -> records the opt-out and says it's done
 *   POST "List-Unsubscribe=One-Click" -> the one-click unsubscribe Gmail and Yahoo send from their own
 *                                  button; records it and answers 200
 * A server page rather than an app page, so it works on production behind the coming-soon page.
 */

type Lang = "en" | "ar";
type Key = keyof typeof en;

const escape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function say(lang: Lang, key: Key, values: Record<string, string> = {}): string {
  const text = (lang === "ar" ? ar : en)[key];
  return escape(text).replace(/\{(\w+)\}/g, (match, name: string) =>
    values[name] !== undefined ? `<bdi dir="ltr">${escape(values[name])}</bdi>` : match,
  );
}

function page(lang: Lang, body: string, status = 200): NetlifyResponse {
  const rtl = lang === "ar";
  const font = rtl ? "Tahoma,'Segoe UI',Arial,sans-serif" : "'Rubik',Arial,Helvetica,sans-serif";
  const html = `<!DOCTYPE html>
<html lang="${lang}" dir="${rtl ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${say(lang, "unsubscribe.title")} · Battuta Huna</title>
<style>
  body { margin:0; background:#F3F1FB; font-family:${font}; color:#313131; }
  main { max-width:440px; margin:12vh auto 0; background:#fff; border-radius:22px; padding:36px 32px; text-align:center; }
  img { width:56px; height:56px; }
  h1 { font-size:22px; margin:14px 0 10px; }
  p { font-size:15px; line-height:23px; color:#636363; margin:0; }
  button { margin-top:22px; background:#FE9C5E; color:#fff; border:0; border-radius:24px; font:600 16px ${font}; padding:13px 34px; cursor:pointer; }
  a { color:#6155CC; }
</style>
</head>
<body>
<main>
<img src="/email/logo.png" alt="Battuta Huna">
<h1>${say(lang, "unsubscribe.title")}</h1>
${body}
</main>
</body>
</html>
`;
  return { statusCode: status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }, body: html };
}

export async function recordUnsubscribe(email: string, list: EmailList): Promise<boolean> {
  const saved = await supabaseRest("email_unsubscribes?on_conflict=email,list", {
    body: { email, list },
    prefer: "resolution=ignore-duplicates,return=minimal",
  });
  if (!saved || !saved.ok) return false;
  if (list === "offers") {
    // Offers are only sent with consent; withdrawing it here also withdraws it on the account.
    const now = new Date().toISOString();
    await supabaseRest(`profiles?email=eq.${encodeURIComponent(email)}`, {
      method: "PATCH",
      body: { marketing_consent: false, marketing_consent_at: now, updated_at: now },
      prefer: "return=minimal",
    });
  }
  return true;
}

async function handle(event: NetlifyEvent & { isBase64Encoded?: boolean; queryStringParameters?: Record<string, string | undefined> }): Promise<NetlifyResponse> {
  const query = event.queryStringParameters || {};
  const lang: Lang = query.lang === "ar" ? "ar" : "en";
  const target = readUnsubscribeToken(query.t || "", unsubscribeSecret());
  const support = { email: SUPPORT_EMAIL };

  if (event.httpMethod === "GET") {
    if (!target) return page(lang, `<p>${say(lang, "unsubscribe.invalid", support)}</p>`, 400);
    const form = `<form method="post"><button type="submit">${say(lang, "unsubscribe.confirm")}</button></form>`;
    return page(lang, `<p>${say(lang, `unsubscribe.body.${target.list}` as Key, { email: target.email })}</p>\n${form}`);
  }
  if (event.httpMethod !== "POST") return { statusCode: 405, headers: { Allow: "GET, POST" }, body: "" };

  const body = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body || "";
  const oneClick = body.includes("List-Unsubscribe=One-Click");
  if (!target) return oneClick ? { statusCode: 400, headers: {}, body: "" } : page(lang, `<p>${say(lang, "unsubscribe.invalid", support)}</p>`, 400);

  const ok = await recordUnsubscribe(target.email, target.list);
  if (oneClick) return { statusCode: ok ? 200 : 503, headers: {}, body: "" };
  return ok ? page(lang, `<p>${say(lang, "unsubscribe.done")}</p>`) : page(lang, `<p>${say(lang, "unsubscribe.failed")}</p>`, 503);
}

export const handler = withErrorReporting("unsubscribe", handle);
