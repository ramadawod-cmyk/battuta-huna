/*
 * Google Places API (New) request and response handling, and matching its answers to generated places, shared by the places-lookup and
 * refresh-place-locations Netlify functions (and unit-tested here). No browser or network code:
 * the functions do the fetching with the server-only GOOGLE_PLACES_KEY.
 *
 * Billing: a Text Search asking for location, business status and primary type bills the Text
 * Search Pro SKU; a Place Details call asking only for ID and location bills Place Details
 * Essentials (business status would make it Pro). Field masks are kept to exactly these fields so
 * no request lands in a pricier SKU.
 */

import { haversineMeters } from "./distance";

export const TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
export const TEXT_SEARCH_FIELDS = "places.id,places.location,places.businessStatus,places.primaryType";
export const PLACE_DETAILS_FIELDS = "id,location";

// The Text Search location bias accepts a circle of at most 50 km.
const BIAS_RADIUS_METERS = 50_000;

export type LookupInput = { name: string; lat?: number | null; lng?: number | null };

/** A place Google found: its ID, its real coordinates, whether it still operates, and its main type. */
export type PlaceMatch = { placeId: string; lat: number; lng: number; closed: boolean; primaryType?: string };

/** Per place: a match, or `null` when Google has no such place (likely invented or misnamed). */
export type LookupResult = PlaceMatch | null;

export function textSearchBody(place: LookupInput, city: string, country: string) {
  const body: Record<string, unknown> = {
    textQuery: [place.name, city, country].filter(Boolean).join(", "),
    maxResultCount: 1,
    languageCode: "en",
  };
  // The AI's coordinates are roughly right even when not exact, so they steer Google towards the
  // right namesake (there's a Masmak in more than one town).
  if (Number.isFinite(place.lat) && Number.isFinite(place.lng)) {
    body.locationBias = {
      circle: { center: { latitude: place.lat, longitude: place.lng }, radius: BIAS_RADIUS_METERS },
    };
  }
  return body;
}

type GooglePlace = {
  id?: unknown;
  location?: { latitude?: unknown; longitude?: unknown };
  businessStatus?: unknown;
  primaryType?: unknown;
};

/** One Google place object to a match, or null if it lacks an ID or coordinates. */
export function toPlaceMatch(place: GooglePlace | undefined | null): PlaceMatch | null {
  if (!place || typeof place.id !== "string" || !place.id) return null;
  const lat = place.location?.latitude;
  const lng = place.location?.longitude;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const match: PlaceMatch = { placeId: place.id, lat, lng, closed: place.businessStatus === "CLOSED_PERMANENTLY" };
  if (typeof place.primaryType === "string" && place.primaryType) match.primaryType = place.primaryType;
  return match;
}

export function parseTextSearch(response: unknown): LookupResult {
  const places = (response as { places?: GooglePlace[] } | null)?.places;
  return Array.isArray(places) ? toPlaceMatch(places[0]) : null;
}

/** Google place IDs are URL-safe tokens; anything else is refused before it reaches a URL. */
export function isPlaceId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{10,300}$/.test(value);
}

// --- Matching lookups to generated places ---------------------------------------------------------

/** Places per places-lookup request; classifyLookups reads results in batches of this size. */
export const LOOKUP_BATCH_SIZE = 25;

/** Per batch: one answer per place (or an error), or null when the whole batch failed. */
export type BatchResult = (LookupResult | { error: true })[] | null;

// The AI's coordinates are usually within a few km of the real place (Masmak was 6 km off). A
// Google result much further away is more likely a namesake than the place: "Edge of the World"
// matched a tour company's office in Riyadh, 75 km from the cliffs.
const MAX_KM_FROM_AI_PIN = 25;
// Google results of these types are a business named after the place, not the place itself --
// unless the generated place is itself a tour.
const NAMESAKE_TYPES = new Set(["tour_agency", "travel_agency", "real_estate_agency", "tourist_information_center"]);

/** Whether a Google result is believably the generated place, not a namesake. */
function believable(row: Locatable, match: PlaceMatch): boolean {
  if (Number.isFinite(row.lat) && Number.isFinite(row.lng) && haversineMeters(row.lat, row.lng, match.lat, match.lng) > MAX_KM_FROM_AI_PIN * 1000) {
    return false;
  }
  return !(match.primaryType && NAMESAKE_TYPES.has(match.primaryType) && !/\btours?\b/i.test(row.name));
}

/** The fields a site or activity row needs for a Google lookup. */
export type Locatable = {
  name: string;
  lat: number;
  lng: number;
  map_url?: string | null;
  google_place_id?: string | null;
  google_location_at?: string | null;
};

export function googleMapsUrl(name: string, placeId: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${encodeURIComponent(placeId)}`;
}

/** What a lookup said about one row. */
export type LookupOutcome<T> =
  | { kind: "located"; row: T } // row with Google's coordinates, place ID and map link applied
  | { kind: "not_found" | "closed" | "doubtful" | "failed" | "duplicate"; row: T };

/**
 * Sorts rows by what their lookup said: located (Google's coordinates, place ID and map link
 * applied), not_found, closed, doubtful (the match looks like a namesake: far from the AI's pin,
 * or a tour agency), failed (no answer), or duplicate (the same Google place as an earlier row or
 * as one in `knownPlaceIds`).
 */
export function classifyLookups<T extends Locatable>(
  rows: T[],
  results: BatchResult[],
  knownPlaceIds: Set<string>,
  now = new Date(),
): LookupOutcome<T>[] {
  const seen = new Set(knownPlaceIds);
  return rows.map((row, i): LookupOutcome<T> => {
    const batch = results[Math.floor(i / LOOKUP_BATCH_SIZE)];
    const result = batch ? batch[i % LOOKUP_BATCH_SIZE] : undefined;
    if (result === undefined || (result && "error" in result)) return { kind: "failed", row };
    if (result === null) return { kind: "not_found", row };
    if (result.closed) return { kind: "closed", row };
    if (!believable(row, result)) return { kind: "doubtful", row };
    if (seen.has(result.placeId)) return { kind: "duplicate", row };
    seen.add(result.placeId);
    return {
      kind: "located",
      row: {
        ...row,
        lat: result.lat,
        lng: result.lng,
        map_url: googleMapsUrl(row.name, result.placeId),
        google_place_id: result.placeId,
        google_location_at: now.toISOString(),
      },
    };
  });
}

/**
 * Applies lookup results to newly generated rows: located rows get Google's location; rows Google
 * doesn't know, reports closed, or finds again as a duplicate are dropped; rows whose lookup
 * failed or looks like a namesake are kept with the AI's version. Exported for tests.
 */
export function applyLookups<T extends Locatable>(
  rows: T[],
  results: BatchResult[],
  knownPlaceIds: Set<string>,
  now = new Date(),
): T[] {
  return classifyLookups(rows, results, knownPlaceIds, now).flatMap((o) => {
    if (o.kind === "located") return [o.row];
    if (o.kind === "failed" || o.kind === "doubtful") return [{ ...o.row, google_place_id: null, google_location_at: null }];
    return [];
  });
}

