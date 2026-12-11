import { getDeviceId } from "./device";
import { clearSession, getSession, setSession } from "./sessionStore";

type JsonBody = Record<string, unknown> | unknown[] | null;

class HttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function postJson(url: string, body: JsonBody, extraHeaders?: Record<string, string>): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-device-id": getDeviceId(),
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new HttpError(data?.error || `Request to ${url} failed with status ${res.status}`, res.status);
  }
  return data;
}

// One refresh in flight at a time -- several requests failing with 401 at once (e.g. a page that
// fires a few db() calls on load right after the token expired) all wait on the same refresh.
let refreshInFlight: Promise<boolean> | null = null;

function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const current = getSession();
      if (!current?.refresh_token) return false;
      try {
        const { session } = await postJson("/.netlify/functions/auth-proxy", {
          action: "refresh",
          refreshToken: current.refresh_token,
        });
        setSession({
          access_token: session.access_token,
          refresh_token: session.refresh_token || current.refresh_token,
          user: session.user || current.user,
        });
        return true;
      } catch {
        // Refresh token is dead too -- drop the stale session so the app behaves as signed out
        // instead of failing every request.
        clearSession();
        return false;
      }
    })().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

function authHeader(): Record<string, string> {
  const token = getSession()?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Supabase CRUD proxy — mirrors every `action` the legacy PWA's db() helper used. Sends the
 * signed-in user's access token (the server verifies it; it never trusts a user id in the body),
 * and transparently refreshes an expired token once before giving up.
 */
export async function db(action: string, data: Record<string, unknown> = {}): Promise<any> {
  const url = "/.netlify/functions/supabase-proxy";
  try {
    return await postJson(url, { action, data }, authHeader());
  } catch (err) {
    if (!(err instanceof HttpError) || err.status !== 401) throw err;
    if (!(await refreshSession())) {
      throw new Error("Your sign-in has expired. Please sign in again.");
    }
    return postJson(url, { action, data }, authHeader());
  }
}

/** Supabase Auth proxy — magic link + session + guest trip migration. */
export function authApi(action: string, data: Record<string, unknown> = {}): Promise<any> {
  return postJson("/.netlify/functions/auth-proxy", { action, ...data });
}

type PlanAgentMessage = { role: "user" | "assistant"; content: string };

/** Claude proxy used for trip planning conversation + POI/description generation. */
export async function planAgent(system: string, messages: PlanAgentMessage[]): Promise<string> {
  const res = await fetch("/.netlify/functions/plan-agent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ system, messages }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || data?.error || "AI request failed");
  }
  const text = data?.content?.[0]?.text;
  if (typeof text !== "string") {
    throw new Error("Unexpected AI response shape");
  }
  return text;
}

export type WikiImage = {
  url: string;
  raw: string;
  width: number;
  height: number;
  attribution: string;
};

/** Wikimedia image lookup — single thumbnail by title, or up to 5 by search. */
export async function wikiImageByTitle(title: string): Promise<{ url: string; title: string } | null> {
  const res = await fetch(`/.netlify/functions/wiki-image?title=${encodeURIComponent(title)}`);
  if (!res.ok) return null;
  return res.json();
}

export async function wikiImagesBySearch(search: string): Promise<WikiImage[]> {
  const res = await fetch(`/.netlify/functions/wiki-image?search=${encodeURIComponent(search)}`);
  if (!res.ok) return [];
  const data = await res.json();
  return data.images || [];
}

export type UnsplashCityImage = { url: string; creditName: string | null; creditUrl: string | null };

/** Unsplash city photo lookup -- the Access Key stays server-side in the Netlify function, never shipped to the client. */
export async function unsplashCityImage(cityName: string, countryName?: string): Promise<UnsplashCityImage | null> {
  const params = new URLSearchParams({ city: cityName });
  if (countryName) params.set("country", countryName);
  const res = await fetch(`/.netlify/functions/unsplash-image?${params.toString()}`);
  if (!res.ok) return null;
  const data = await res.json();
  return data?.url ? data : null;
}
