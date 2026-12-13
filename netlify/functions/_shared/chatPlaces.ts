import { supabaseRest } from "./supabase";
import { isPlaceId } from "../../../src/lib/googlePlacesApi";
import { normalizePlaceName, type ChatPlace } from "../../../src/lib/chatPlaces";

/*
 * Finds the Google place IDs for the places Battuta named in a chat reply, cheapest source first:
 *   1. the trip's own stops (already loaded, free);
 *   2. places we have saved for the trip's cities (our database, free);
 *   3. Google Text Search asking for place IDs only -- the "Text Search Essentials (IDs Only)" SKU,
 *      free without limit on Google's price list. Nothing else is asked for, so no request lands in
 *      a paid SKU. Places found this way are shown, not saved to our database.
 * A place none of these finds gets no card. Any failure here only means fewer cards.
 */

const TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
const ID_ONLY_FIELDS = "places.id";
const GOOGLE_TIMEOUT_MS = 4000;

type Slot = { name?: unknown; nameAr?: unknown; placeId?: unknown };

function tripStops(days: unknown): Slot[] {
  if (!Array.isArray(days)) return [];
  return days.flatMap((d) => (d && Array.isArray((d as { slots?: unknown }).slots) ? ((d as { slots: Slot[] }).slots) : []));
}

function tripCities(city: string | null): string[] {
  return (city || "").split(",").map((c) => c.trim()).filter(Boolean);
}

async function savedPlaces(cities: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (cities.length === 0) return found;
  const list = cities.map((c) => `"${c.replace(/["\\]/g, "")}"`).join(",");
  const cityRes = await supabaseRest(`cities?name=in.(${encodeURIComponent(list)})&select=id`, { method: "GET" });
  if (!cityRes || !cityRes.ok) return found;
  const ids = ((await cityRes.json()) as { id: unknown }[]).map((c) => c.id).filter((id) => typeof id === "string" || typeof id === "number");
  if (ids.length === 0) return found;
  // Sites first, so a site wins over an activity of the same name.
  for (const table of ["sites", "activities"]) {
    const res = await supabaseRest(
      `${table}?city_id=in.(${ids.join(",")})&google_place_id=not.is.null&select=name,name_ar,google_place_id`,
      { method: "GET" },
    );
    if (!res || !res.ok) continue;
    for (const row of (await res.json()) as { name: unknown; name_ar: unknown; google_place_id: unknown }[]) {
      if (!isPlaceId(row.google_place_id)) continue;
      for (const name of [row.name, row.name_ar]) {
        if (typeof name === "string" && name) {
          const key = normalizePlaceName(name);
          if (!found.has(key)) found.set(key, row.google_place_id);
        }
      }
    }
  }
  return found;
}

async function googleIdOnly(name: string, city: string): Promise<string | null> {
  const key = process.env.GOOGLE_PLACES_KEY;
  if (!key) return null;
  const res = await fetch(TEXT_SEARCH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": ID_ONLY_FIELDS },
    body: JSON.stringify({ textQuery: [name, city].filter(Boolean).join(", "), pageSize: 1, languageCode: "en" }),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Google Places ${res.status}`);
  const id = ((await res.json()) as { places?: { id?: unknown }[] })?.places?.[0]?.id;
  return isPlaceId(id) ? id : null;
}

export async function findChatPlaces(names: string[], trip: { city: string | null; days: unknown }): Promise<ChatPlace[]> {
  if (names.length === 0) return [];
  const ids = new Map<string, string>();
  for (const slot of tripStops(trip.days)) {
    if (!isPlaceId(slot.placeId)) continue;
    for (const name of [slot.name, slot.nameAr]) {
      if (typeof name === "string" && name) ids.set(normalizePlaceName(name), slot.placeId);
    }
  }
  const cities = tripCities(trip.city);
  // Loaded once, and only if some name isn't a stop on the trip.
  let saved: Promise<Map<string, string>> | null = null;

  const results = await Promise.all(
    names.map(async (name): Promise<ChatPlace | null> => {
      const key = normalizePlaceName(name);
      const fromTrip = ids.get(key);
      if (fromTrip) return { name, placeId: fromTrip };
      try {
        saved ??= savedPlaces(cities).catch(() => new Map<string, string>());
        const fromSaved = (await saved).get(key);
        if (fromSaved) return { name, placeId: fromSaved };
        const fromGoogle = await googleIdOnly(name, cities[0] || "");
        return fromGoogle ? { name, placeId: fromGoogle } : null;
      } catch (err) {
        console.warn("[trip-chat] place lookup failed", err instanceof Error ? err.message : err);
        return null;
      }
    }),
  );
  // Two names can land on the same place; show it once.
  const seen = new Set<string>();
  return results.filter((p): p is ChatPlace => !!p && !seen.has(p.placeId) && !!seen.add(p.placeId));
}
