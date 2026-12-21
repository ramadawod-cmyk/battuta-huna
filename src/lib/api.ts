import type { AiTaskName } from "./ai/tasks";
import type { EditAllowance } from "./editAllowance";
import { getDeviceId } from "./device";
import { clearSession, getSession, setSession } from "./sessionStore";
import type { DayWarning, EditPreviewItem } from "./tripEdits";
import type { TripDay } from "./types";

type JsonBody = Record<string, unknown> | unknown[] | null;

class HttpError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.status = status;
    this.code = code;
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
    throw new HttpError(data?.error || `Request to ${url} failed with status ${res.status}`, res.status, data?.code ?? null);
  }
  return data;
}

// One refresh in flight at a time -- several requests failing with 401 at once (e.g. a page that
// fires a few db() calls on load right after the token expired) all wait on the same refresh.
// "refreshed": retry with the new token. "expired": the refresh token itself was rejected, the
// session is gone. "unavailable": couldn't reach the server -- keep the session, try again later.
type RefreshResult = "refreshed" | "expired" | "unavailable";
let refreshInFlight: Promise<RefreshResult> | null = null;

/** Fired on window when a dead session is cleared, so AuthContext can drop to signed-out. */
export const SESSION_EXPIRED_EVENT = "bh-session-expired";

function expireSession(): RefreshResult {
  clearSession();
  window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  return "expired";
}

function refreshSession(): Promise<RefreshResult> {
  if (!refreshInFlight) {
    refreshInFlight = (async (): Promise<RefreshResult> => {
      const current = getSession();
      if (!current?.refresh_token) return expireSession();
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
        return "refreshed";
      } catch (err) {
        // Only a 401 means the refresh token itself is dead -- drop the session so the app behaves
        // as signed out. A network error or 5xx must not sign anyone out.
        if (err instanceof HttpError && err.status === 401) return expireSession();
        return "unavailable";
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
export function db(action: string, data: Record<string, unknown> = {}): Promise<any> {
  return signedInPost("/.netlify/functions/supabase-proxy", { action, data });
}

/** POST with the device id and the signed-in user's token, refreshing an expired token once. */
async function signedInPost(url: string, body: JsonBody): Promise<any> {
  try {
    return await postJson(url, body, authHeader());
  } catch (err) {
    if (!(err instanceof HttpError) || err.status !== 401) throw err;
    const result = await refreshSession();
    if (result === "expired") throw new Error("Your sign-in has expired. Please sign in again.");
    if (result === "unavailable") throw new Error("Couldn't reach the server. Please try again.");
    return postJson(url, body, authHeader());
  }
}

export type TripChatMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  edit: TripChatEdit | null;
  edit_status: "pending" | "applied" | "cancelled" | null;
  created_at: string;
};

/** A change Battuta proposed, as the preview shows it (see src/lib/tripEdits.ts). */
export type TripChatEdit = { summary: string; preview: EditPreviewItem[]; warnings?: DayWarning[] };

/**
 * What the trip chat answers. `versions`: the message ids of applied edits that can still be
 * undone, newest first. `days`: the trip's plan after an apply or undo.
 */
export type TripChatResponse = {
  messages?: TripChatMessage[];
  message?: TripChatMessage;
  days?: TripDay[];
  versions?: (number | null)[];
  /** The chat's use so far: questions asked and edits applied (an undone edit still counts). For the free allowance in M4. */
  counts?: { questions: number; edits: number } | null;
  /** The free changes left on this trip (src/lib/editAllowance.ts); null when unknown. */
  allowance?: EditAllowance | null;
};

/** A trip chat request the server refused. `code` is "rate_limited" or "ai_busy" when known. */
export class TripChatError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The trip chat (netlify/functions/trip-chat.ts): only the trip's owner can read or add to it. */
export async function tripChat(
  action: "history" | "send" | "apply" | "cancel" | "undo",
  tripId: string,
  extra: { text?: string; language?: "en" | "ar"; messageId?: number } = {},
): Promise<TripChatResponse> {
  try {
    return await signedInPost("/.netlify/functions/trip-chat", { action, tripId, ...extra });
  } catch (err) {
    if (err instanceof HttpError) throw new TripChatError(err.message, err.status, err.code);
    throw err;
  }
}

/** Supabase Auth proxy — magic link + session + guest trip migration. */
export function authApi(action: string, data: Record<string, unknown> = {}): Promise<any> {
  return postJson("/.netlify/functions/auth-proxy", { action, ...data });
}

/** An auth-proxy action for the signed-in account: sends its access token, refreshing an expired one once. */
export async function accountApi(action: string, data: Record<string, unknown> = {}): Promise<any> {
  const call = () => authApi(action, { ...data, accessToken: getSession()?.access_token });
  try {
    return await call();
  } catch (err) {
    if (!(err instanceof HttpError) || err.status !== 401) throw err;
    const result = await refreshSession();
    if (result !== "refreshed") throw err;
    return call();
  }
}

/** An AI call the server refused or couldn't complete. `code` is "rate_limited" or "ai_busy" when known. */
export class AiTaskError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Runs one named AI task on the server (see src/lib/ai/tasks.ts for every task and its input).
 * The prompt, model and output cap are chosen server-side; this only sends the task's input.
 * `tripId`, when known, is recorded with the call's cost.
 */
export async function aiTask<T extends AiTaskName>(
  task: T,
  input: Record<string, unknown>,
  options: { tripId?: string } = {},
): Promise<string> {
  const res = await fetch("/.netlify/functions/plan-agent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-device-id": getDeviceId() },
    body: JSON.stringify({ task, input, tripId: options.tripId }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new AiTaskError(data?.error || "AI request failed", res.status, data?.code ?? null);
  }
  const text = data?.text;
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

/** Wikimedia image lookup — single thumbnail by title, or up to 5 by search. Throws when Wikimedia is unavailable, so callers can try again rather than treat it as "no image". */
/** Bumped to skip lookups browsers cached before failures stopped being cached (Dec 2026). */
const WIKI_IMAGE_VERSION = 2;

export async function wikiImageByTitle(title: string): Promise<{ url: string; title: string } | null> {
  const res = await fetch(`/.netlify/functions/wiki-image?title=${encodeURIComponent(title)}&v=${WIKI_IMAGE_VERSION}`);
  if (res.status >= 500) throw new Error("Image lookup unavailable");
  if (!res.ok) return null;
  return res.json();
}

// Wikimedia's photo search refuses more than a few searches at once, so a trip with many places
// sends them two at a time.
const SEARCHES_AT_ONCE = 2;
let searchesRunning = 0;
const searchQueue: (() => void)[] = [];

async function oneSearchAtATime<T>(run: () => Promise<T>): Promise<T> {
  // A finished search hands its place straight to the next one waiting.
  if (searchesRunning >= SEARCHES_AT_ONCE) await new Promise<void>((resolve) => searchQueue.push(resolve));
  else searchesRunning++;
  try {
    return await run();
  } finally {
    const next = searchQueue.shift();
    if (next) next();
    else searchesRunning--;
  }
}

export async function wikiImagesBySearch(search: string): Promise<WikiImage[]> {
  const res = await oneSearchAtATime(() => fetch(`/.netlify/functions/wiki-image?search=${encodeURIComponent(search)}&v=${WIKI_IMAGE_VERSION}`));
  if (res.status >= 500) throw new Error("Image lookup unavailable");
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
