import type { Config, Context } from "@netlify/edge-functions";
import { injectSharePreview, isShareToken, type SharePreview } from "../../src/lib/tripSharing.ts";

/*
 * WhatsApp and iMessage build a link's preview from the page's HTML, without running JavaScript,
 * and Battuta is a single-page app whose HTML is the same for every page. So for a shared trip's
 * page this puts the trip's title, description and city picture into the HTML before it is sent.
 * Anything that goes wrong just sends the page unchanged.
 */
export default async (request: Request, context: Context) => {
  const response = await context.next();
  const url = new URL(request.url);
  const token = url.pathname.split("/")[2];
  if (!isShareToken(token) || !(response.headers.get("content-type") || "").includes("text/html")) return response;

  let preview: SharePreview | null = null;
  try {
    const res = await fetch(`${url.origin}/.netlify/functions/supabase-proxy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "getSharePreview", data: { shareToken: token } }),
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) preview = await res.json();
  } catch (err) {
    console.warn("[shared-trip-preview] preview unavailable", err instanceof Error ? err.message : err);
  }
  if (!preview?.title) return response;

  const html = await response.text();
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  // The trip can change or stop being shared at any time.
  headers.set("cache-control", "public, max-age=0, must-revalidate");
  return new Response(injectSharePreview(html, preview, url.href), { status: response.status, headers });
};

export const config: Config = { path: "/shared/*" };
