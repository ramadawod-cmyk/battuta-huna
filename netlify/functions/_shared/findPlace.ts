import { supabaseRest } from "./supabase";
import { ACTIVITY_TYPES } from "../../../src/lib/activityTypes";
import { CATEGORIES } from "../../../src/lib/categories";
import { TEXT_SEARCH_URL } from "../../../src/lib/googlePlacesApi";
import type { Site } from "../../../src/lib/types";

/*
 * Battuta's find_place tool: a Google Places Text Search for a place that is not saved yet (a halal
 * restaurant near tonight's stops, a specific museum the traveller names). The open results become
 * places Battuta may add with propose_edit; a place is saved to our catalogue only when the
 * traveller applies the edit that adds it, so the catalogue grows from what travellers choose.
 *
 * Billing: these fields are all Text Search Pro, the same SKU the itinerary generator uses
 * ($32 per 1,000 past Google's free monthly allowance). One request per call, whatever the count.
 */

export const FIND_PLACE_FIELDS =
  "places.id,places.displayName,places.formattedAddress,places.location,places.businessStatus,places.primaryType,places.primaryTypeDisplayName";
export const FIND_PLACE_PRICE_USD = 0.032;
export const MAX_FINDS_PER_MESSAGE = 3;
const MAX_RESULTS = 5;
const BIAS_RADIUS_METERS = 15_000;
const TIMEOUT_MS = 6000;

export const FIND_PLACE_TOOL = {
  name: "find_place",
  description:
    "Searches Google for real places that are not in the saved list: a kind of place (\"halal restaurant\", \"rooftop cafe\", \"mosque\") or a specific place the traveller names. Returns up to 5 open places with their address, type and location. Any of them can then be added or swapped in with propose_edit, using its name exactly as returned. Search only when the traveller wants a place added or wants to know specific options; it costs money, so search once with a good query rather than several times.",
  input_schema: {
    type: "object" as const,
    properties: {
      query: {
        type: "string",
        description: "What to search for, in English, with an area when it helps: \"halal restaurant near Calle Granada\".",
      },
      city: { type: "string", description: "The trip city to search in, exactly as in THE TRIP's destination." },
      kind: {
        type: "string",
        enum: ["site", "activity"],
        description: "site: a place to visit or eat at. activity: an experience such as a tour, a class or a beach club.",
      },
      category: {
        type: "string",
        enum: [...CATEGORIES, ...ACTIVITY_TYPES],
        description: `For a site, one of: ${CATEGORIES.join(", ")}. For an activity, one of: ${ACTIVITY_TYPES.join(", ")}.`,
      },
    },
    required: ["query", "city", "kind", "category"],
  },
};

export type CityRow = { id: string; name: string; lat: number; lng: number; country: string };

/** The trip's cities with their location, for biasing searches and filing new places. */
export async function loadTripCities(names: string[]): Promise<CityRow[]> {
  if (names.length === 0) return [];
  const list = names.map((c) => `"${c.replace(/["\\]/g, "")}"`).join(",");
  const res = await supabaseRest(`cities?name=in.(${encodeURIComponent(list)})&select=id,name,lat,lng,countries(name)`, { method: "GET" });
  if (!res || !res.ok) return [];
  return ((await res.json()) as { id: string; name: string; lat: number; lng: number; countries: { name: string } | null }[])
    .filter((c) => typeof c.id === "string" && /^[a-z0-9_-]{1,100}$/i.test(c.id))
    .map((c) => ({ id: c.id, name: c.name, lat: c.lat, lng: c.lng, country: c.countries?.name ?? "" }));
}

/** "Café de Paris" -> "cafe-de-paris": the same slug the generator uses for place ids. */
export function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

type GooglePlace = {
  id?: unknown;
  displayName?: { text?: unknown };
  formattedAddress?: unknown;
  location?: { latitude?: unknown; longitude?: unknown };
  businessStatus?: unknown;
  primaryTypeDisplayName?: { text?: unknown };
};

/** Google's answer as places Battuta may add (open ones only), in the Site shape edits use. */
export function parseFoundPlaces(response: unknown, city: CityRow, kind: "site" | "activity", category: string): { site: Site; address: string; type: string }[] {
  const places = (response as { places?: GooglePlace[] } | null)?.places;
  if (!Array.isArray(places)) return [];
  const found: { site: Site; address: string; type: string }[] = [];
  for (const p of places) {
    const name = typeof p.displayName?.text === "string" ? p.displayName.text.trim().slice(0, 150) : "";
    const lat = p.location?.latitude;
    const lng = p.location?.longitude;
    if (typeof p.id !== "string" || !p.id || !name || typeof lat !== "number" || typeof lng !== "number") continue;
    if (p.businessStatus === "CLOSED_PERMANENTLY" || p.businessStatus === "CLOSED_TEMPORARILY") continue;
    found.push({
      site: {
        id: `${city.id}-${slugify(name)}`,
        city_id: city.id,
        name,
        category,
        tags: [],
        description: "",
        lat,
        lng,
        map_url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${encodeURIComponent(p.id)}`,
        google_place_id: p.id,
        google_location_at: new Date().toISOString(),
        kind,
      },
      address: typeof p.formattedAddress === "string" ? p.formattedAddress.slice(0, 200) : "",
      type: typeof p.primaryTypeDisplayName?.text === "string" ? p.primaryTypeDisplayName.text.slice(0, 60) : "",
    });
  }
  return found;
}

export async function searchPlaces(key: string, query: string, city: CityRow): Promise<unknown> {
  const body: Record<string, unknown> = {
    textQuery: [query, city.name, city.country].filter(Boolean).join(", "),
    maxResultCount: MAX_RESULTS,
    languageCode: "en",
  };
  if (Number.isFinite(city.lat) && Number.isFinite(city.lng)) {
    body.locationBias = { circle: { center: { latitude: city.lat, longitude: city.lng }, radius: BIAS_RADIUS_METERS } };
  }
  const res = await fetch(TEXT_SEARCH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": FIND_PLACE_FIELDS },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Google Places ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/** A new place as a row for the sites or activities table, saved when the traveller applies the edit. */
export function newPlaceRow(site: Site): { table: "sites" | "activities"; row: Record<string, unknown> } {
  const common = {
    id: site.id,
    city_id: site.city_id,
    name: site.name,
    name_ar: site.name_ar ?? null,
    tags: site.tags ?? [],
    description: site.description,
    description_ar: site.description_ar ?? null,
    lat: site.lat,
    lng: site.lng,
    map_url: site.map_url ?? null,
    duration_minutes: site.duration_minutes ?? null,
    google_place_id: site.google_place_id ?? null,
    google_location_at: site.google_location_at ?? null,
    source: "chat",
    review_status: "ai_complete",
  };
  return site.kind === "activity"
    ? { table: "activities", row: { ...common, activity_type: site.category } }
    : { table: "sites", row: { ...common, category: site.category } };
}
