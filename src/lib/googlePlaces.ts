import { getDeviceId } from "./device";
import { haversineMeters } from "./geo";
import type { LookupResult, PlaceMatch } from "./googlePlacesApi";

/*
 * Puts newly generated places on Google's map: each is looked up on Google Places (through the
 * places-lookup function) and gets Google's real coordinates and place ID. Places Google has no
 * record of, or reports as closed for good, are dropped -- an AI-invented or closed place is worse
 * than a missing one. When the lookup isn't available (no key configured, rate limit, network),
 * the places are kept as generated, with the AI's coordinates.
 */

const BATCH_SIZE = 25;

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

type BatchResult = (LookupResult | { error: true })[] | null;

async function lookUpBatch(rows: Locatable[], city: string, country: string): Promise<BatchResult> {
  try {
    const res = await fetch("/.netlify/functions/places-lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-device-id": getDeviceId() },
      body: JSON.stringify({ city, country, places: rows.map((r) => ({ name: r.name, lat: r.lat, lng: r.lng })) }),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return Array.isArray(data?.results) && data.results.length === rows.length ? data.results : null;
  } catch {
    return null;
  }
}

export function googleMapsUrl(name: string, placeId: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${encodeURIComponent(placeId)}`;
}

/**
 * Applies lookup results to rows: located rows get Google's coordinates, place ID and map link;
 * rows Google doesn't know or reports closed are dropped; rows whose lookup failed, or whose match
 * looks like a namesake (far from the AI's pin, or a tour agency), are kept as they were. Two rows that turn out to be the same Google place, or a place the city already has
 * (`knownPlaceIds`), keep only the first. Exported for tests.
 */
export function applyLookups<T extends Locatable>(
  rows: T[],
  results: BatchResult[],
  knownPlaceIds: Set<string>,
  now = new Date(),
): T[] {
  const seen = new Set(knownPlaceIds);
  const kept: T[] = [];
  rows.forEach((row, i) => {
    const batch = results[Math.floor(i / BATCH_SIZE)];
    const result = batch ? batch[i % BATCH_SIZE] : undefined;
    // No answer at all (lookup unavailable, or this one place errored), or an answer that looks
    // like a different place with the same name: keep the AI's version.
    if (result === undefined || (result && "error" in result) || (result && !result.closed && !believable(row, result))) {
      kept.push({ ...row, google_place_id: null, google_location_at: null });
      return;
    }
    if (result === null || result.closed) return;
    if (seen.has(result.placeId)) return;
    seen.add(result.placeId);
    kept.push({
      ...row,
      lat: result.lat,
      lng: result.lng,
      map_url: googleMapsUrl(row.name, result.placeId),
      google_place_id: result.placeId,
      google_location_at: now.toISOString(),
    });
  });
  return kept;
}

/** Looks rows up on Google, in batches, and returns them with Google's locations applied. */
export async function locateWithGoogle<T extends Locatable>(
  rows: T[],
  city: string,
  country: string,
  existing: Locatable[] = [],
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const batches: T[][] = [];
  for (let i = 0; i < rows.length; i += BATCH_SIZE) batches.push(rows.slice(i, i + BATCH_SIZE));
  const results = await Promise.all(batches.map((batch) => lookUpBatch(batch, city, country)));
  const known = new Set(existing.map((e) => e.google_place_id).filter((id): id is string => !!id));
  return applyLookups(rows, results, known);
}
