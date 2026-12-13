import { header, type NetlifyEvent } from "./aiUsage";
import { supabaseRest } from "./supabase";

/*
 * Who may read or change a trip from a Netlify function -- the same rule supabase-proxy.js applies
 * to trip writes. A trip in an account (auth_user_id set) belongs to that account: only a request
 * with that user's verified Supabase token reaches it. A guest trip (no account) belongs to the
 * device that made it.
 */

export type Caller =
  | { ok: true; userId: string | null; deviceId: string }
  | { ok: false; status: number; error: string };

/** Verifies the Authorization token (if any) with Supabase Auth. Never trusts a user id in the body. */
export async function identifyCaller(event: NetlifyEvent, deviceId: string | null): Promise<Caller> {
  if (!deviceId) return { ok: false, status: 400, error: "Missing device id" };
  const match = /^Bearer\s+(.+)$/i.exec(header(event, "authorization"));
  if (!match) return { ok: true, userId: null, deviceId };
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return { ok: false, status: 503, error: "Sign-in check unavailable, please try again" };
  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${match[1].trim()}` },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 401 || res.status === 403) return { ok: false, status: 401, error: "Session expired" };
    const user = (await res.json().catch(() => null)) as { id?: string } | null;
    if (res.ok && user?.id) return { ok: true, userId: user.id, deviceId };
  } catch {
    // fall through
  }
  return { ok: false, status: 503, error: "Sign-in check unavailable, please try again" };
}

/** A PostgREST filter matching only the trips this caller owns. */
export function ownedTripFilter(caller: { userId: string | null; deviceId: string }): string {
  const guestTrip = `and(auth_user_id.is.null,user_id.eq.${encodeURIComponent(caller.deviceId)})`;
  return caller.userId ? `or=(auth_user_id.eq.${encodeURIComponent(caller.userId)},${guestTrip})` : `or=(${guestTrip})`;
}

export type OwnedTrip = {
  id: string;
  city: string | null;
  dates: string | null;
  duration: number | null;
  group_type: string | null;
  pace: string | null;
  budget: string | null;
  traveler_notes: string | null;
  days: unknown;
};

/** The trip if the caller owns it, otherwise null (not theirs, or no such trip). */
export async function loadOwnedTrip(
  tripId: string,
  caller: { userId: string | null; deviceId: string },
): Promise<OwnedTrip | null> {
  if (!/^[0-9a-f-]{36}$/i.test(tripId)) return null;
  const select = "id,city,dates,duration,group_type,pace,budget,traveler_notes,days";
  const res = await supabaseRest(`trips?id=eq.${tripId}&${ownedTripFilter(caller)}&select=${select}`, { method: "GET" });
  if (!res) throw new Error("Supabase not configured");
  if (!res.ok) throw new Error(`Trip lookup failed: ${res.status}`);
  const rows = (await res.json()) as OwnedTrip[];
  return rows[0] ?? null;
}
