import { supabaseRest } from "./_shared/supabase";
import { withErrorReporting } from "./_shared/errors";
import { PLACE_DETAILS_FIELDS, isPlaceId, toPlaceMatch } from "../../src/lib/googlePlacesApi";

/*
 * Runs daily (netlify.toml). Google's terms let us keep a place's coordinates for at most 30 days,
 * so this re-fetches, by place ID, the coordinates of every stored place fetched more than
 * REFRESH_AFTER_DAYS ago, then copies the fresh coordinates into saved trips
 * (sync_trip_slot_locations), whose stops keep their own copy. Place Details asking only for
 * location and business status bills Place Details Essentials (10,000 free a month).
 */

const REFRESH_AFTER_DAYS = 25;
const BATCH_PER_TABLE = 200;
const CONCURRENCY = 6;

type Row = { id: string; google_place_id: string };

async function staleRows(table: "sites" | "activities", before: string): Promise<Row[]> {
  const res = await supabaseRest(
    `${table}?select=id,google_place_id&google_place_id=not.is.null&google_location_at=lt.${encodeURIComponent(before)}` +
      `&order=google_location_at.asc&limit=${BATCH_PER_TABLE}`,
    { method: "GET" },
  );
  if (!res?.ok) throw new Error(`Reading ${table} failed: ${res ? res.status : "Supabase not configured"}`);
  return (await res.json()) as Row[];
}

async function refreshOne(key: string, table: string, row: Row): Promise<"updated" | "gone" | "failed"> {
  if (!isPlaceId(row.google_place_id)) return "failed";
  const res = await fetch(`https://places.googleapis.com/v1/places/${row.google_place_id}`, {
    headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": PLACE_DETAILS_FIELDS },
    signal: AbortSignal.timeout(6000),
  });
  const patch = (body: Record<string, unknown>) =>
    supabaseRest(`${table}?id=eq.${encodeURIComponent(row.id)}`, { method: "PATCH", body, prefer: "return=minimal" });

  if (res.status === 404) {
    // Google no longer knows this place. Its coordinates came from Google, so they can't be kept
    // as Google data: unlink it, so the place stops counting as Google-located.
    await patch({ google_place_id: null, google_location_at: null });
    return "gone";
  }
  if (!res.ok) return "failed";
  const match = toPlaceMatch(await res.json());
  if (!match) return "failed";
  const saved = await patch({ lat: match.lat, lng: match.lng, google_location_at: new Date().toISOString() });
  return saved?.ok ? "updated" : "failed";
}

const handle = async () => {
  const key = process.env.GOOGLE_PLACES_KEY;
  if (!key) {
    console.log("[refresh-place-locations] GOOGLE_PLACES_KEY not set; nothing to do");
    return { statusCode: 200, body: "not configured" };
  }
  const before = new Date(Date.now() - REFRESH_AFTER_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const counts = { updated: 0, gone: 0, failed: 0 };

  for (const table of ["sites", "activities"] as const) {
    const rows = await staleRows(table, before);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, rows.length) }, async () => {
        while (next < rows.length) {
          const row = rows[next++];
          try {
            counts[await refreshOne(key, table, row)]++;
          } catch (err) {
            counts.failed++;
            console.warn("[refresh-place-locations]", table, row.id, err instanceof Error ? err.message : err);
          }
        }
      }),
    );
  }

  const synced = await supabaseRest("rpc/sync_trip_slot_locations", { body: {}, timeoutMs: 20_000 });
  const trips = synced?.ok ? await synced.json() : null;
  console.log("[refresh-place-locations]", JSON.stringify({ ...counts, tripsUpdated: trips }));
  return { statusCode: 200, body: JSON.stringify({ ...counts, tripsUpdated: trips }) };
};

// Errors and 5xx answers go to Sentry when SENTRY_DSN is set (_shared/errors.ts).
export const handler = withErrorReporting("refresh-place-locations", handle);
