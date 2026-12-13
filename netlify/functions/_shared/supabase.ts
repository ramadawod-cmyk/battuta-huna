/** Supabase REST access with the server-only service role key, for Netlify functions. */

export function supabaseConfig(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url: url.replace(/\/$/, ""), key } : null;
}

/** A request to /rest/v1/<path>, or null when Supabase isn't configured. */
export async function supabaseRest(
  path: string,
  init: { method?: string; body?: unknown; prefer?: string; timeoutMs?: number } = {},
): Promise<Response | null> {
  const config = supabaseConfig();
  if (!config) return null;
  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: config.key };
  // Legacy keys are JWTs and also go in Authorization; new-style `sb_secret_...` keys must only be
  // sent as apikey (Supabase rejects them as a Bearer token).
  if (config.key.startsWith("eyJ")) headers.Authorization = `Bearer ${config.key}`;
  if (init.prefer) headers.Prefer = init.prefer;
  return fetch(`${config.url}/rest/v1/${path}`, {
    method: init.method || "POST",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(init.timeoutMs ?? 5000),
  });
}
