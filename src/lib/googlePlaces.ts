import { getDeviceId } from "./device";
import { applyLookups, LOOKUP_BATCH_SIZE as BATCH_SIZE, type BatchResult, type Locatable } from "./googlePlacesApi";

// Matching Google's answers to the generated places is shared with the server (googlePlacesApi.ts).
export { applyLookups, classifyLookups, googleMapsUrl, type BatchResult, type Locatable, type LookupOutcome } from "./googlePlacesApi";

/*
 * Puts newly generated places on Google's map: each is looked up on Google Places (through the
 * places-lookup function) and gets Google's real coordinates and place ID. Places Google has no
 * record of, or reports as closed for good, are dropped -- an AI-invented or closed place is worse
 * than a missing one. When the lookup isn't available (no key configured, rate limit, network),
 * the places are kept as generated, with the AI's coordinates.
 */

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

/** Looks rows up on Google through the places-lookup function, in batches of 25. */
export async function lookUpOnGoogle(rows: Locatable[], city: string, country: string): Promise<BatchResult[]> {
  const batches: Locatable[][] = [];
  for (let i = 0; i < rows.length; i += BATCH_SIZE) batches.push(rows.slice(i, i + BATCH_SIZE));
  return Promise.all(batches.map((batch) => lookUpBatch(batch, city, country)));
}

/** Looks rows up on Google and returns them with Google's locations applied (see applyLookups). */
export async function locateWithGoogle<T extends Locatable>(
  rows: T[],
  city: string,
  country: string,
  existing: Locatable[] = [],
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const results = await lookUpOnGoogle(rows, city, country);
  const known = new Set(existing.map((e) => e.google_place_id).filter((id): id is string => !!id));
  return applyLookups(rows, results, known);
}
