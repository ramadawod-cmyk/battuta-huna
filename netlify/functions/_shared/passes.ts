import { supabaseRest } from "./supabase";

/**
 * Whether the trip has a paid trip pass that hasn't run out. A pass is paid only once the payment
 * provider's webhook confirmed it. Throws when the passes can't be read, so callers decide.
 */
export async function hasActivePass(tripId: string, today = new Date()): Promise<boolean> {
  const day = today.toISOString().slice(0, 10);
  const res = await supabaseRest(
    `trip_passes?trip_id=eq.${tripId}&status=eq.paid&or=(valid_until.is.null,valid_until.gte.${day})&select=id&limit=1`,
    { method: "GET" },
  );
  if (!res || !res.ok) throw new Error(`Reading passes failed: ${res?.status}`);
  return ((await res.json()) as unknown[]).length > 0;
}
