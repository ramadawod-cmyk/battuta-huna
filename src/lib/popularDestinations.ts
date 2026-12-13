import { aiTask, db } from "./api";
import { slugify } from "./geo";

export type PopularDestination = {
  city: string;
  cityAr: string;
  country: string;
  countryAr: string;
  reason: string;
  reasonAr: string;
  // Absent on rows cached before this field existed -- normalizeSuggestionTags treats that the
  // same as an empty array, so older cached destinations just render no pills.
  tags?: string[];
};

function isValidDestination(d: unknown): d is PopularDestination {
  if (!d || typeof d !== "object") return false;
  const r = d as Record<string, unknown>;
  return ["city", "cityAr", "country", "countryAr", "reason", "reasonAr"].every(
    (key) => typeof r[key] === "string" && (r[key] as string).trim().length > 0,
  );
}

/**
 * Cached per origin city -- generated once via AI, reused by every traveller detected in roughly
 * the same place after that. Keyed by a slug of the origin city name rather than a catalog city
 * id, since the origin can be anywhere in the world, not only a city Battuta has content for.
 */
export async function ensurePopularDestinations(
  originCityName: string,
  originCountryName: string,
): Promise<PopularDestination[]> {
  const originCityId = slugify(originCityName);

  const cached = await db("getPopularDestinations", { originCityId }).catch(() => null);
  if (Array.isArray(cached?.destinations) && cached.destinations.length > 0) {
    return cached.destinations.filter(isValidDestination);
  }

  const text = await aiTask("popularDestinations", { originCity: originCityName, originCountry: originCountryName });

  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end === -1) return [];

  let destinations: PopularDestination[];
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    destinations = Array.isArray(parsed) ? parsed.filter(isValidDestination) : [];
  } catch {
    return [];
  }
  if (destinations.length === 0) return [];

  await db("upsertPopularDestinations", { row: { origin_city_id: originCityId, destinations } }).catch(() => {});
  return destinations;
}
