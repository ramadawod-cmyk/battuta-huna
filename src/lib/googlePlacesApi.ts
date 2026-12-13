/*
 * Google Places API (New) request and response handling, shared by the places-lookup and
 * refresh-place-locations Netlify functions (and unit-tested here). No browser or network code:
 * the functions do the fetching with the server-only GOOGLE_PLACES_KEY.
 *
 * Billing: a Text Search asking for location, business status and primary type bills the Text
 * Search Pro SKU; a Place Details call asking only for ID and location bills Place Details
 * Essentials (business status would make it Pro). Field masks are kept to exactly these fields so
 * no request lands in a pricier SKU.
 */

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
