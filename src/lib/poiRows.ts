import { normalizeCategory } from "./categories";
import { haversineMeters } from "./distance";
import { slugify } from "./slug";

/*
 * Generated places to site rows: shared by the browser (sites.ts) and the place-generation job
 * (netlify/functions/city-places-background.ts), so no browser or network code here.
 */

export type GeneratedPoi = {
  name: string;
  nameAr: string;
  category: string;
  tags: string[];
  description: string;
  descriptionAr: string;
  lat: number;
  lng: number;
  mustSee?: boolean;
  durationMinutes?: number;
};

export function extractJsonArray(text: string): unknown[] {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end === -1 || end < start) {
    throw new Error("AI response did not contain a JSON array");
  }
  return JSON.parse(text.slice(start, end + 1));
}

// The same landmark can come back under two names at effectively identical coordinates ("Notre-Dame
// Cathedral" and "Cathédrale Notre-Dame de Paris"): treat two places this close as the same place.
export const NEAR_DUPLICATE_METERS = 150;

export function isNearDuplicate(poi: { lat: number; lng: number }, against: { lat: number; lng: number }[]): boolean {
  return against.some((p) => haversineMeters(p.lat, p.lng, poi.lat, poi.lng) < NEAR_DUPLICATE_METERS);
}

/**
 * Valid generated places, minus exact-name repeats of each other or of `avoid`. Not by distance: one
 * list comes from one answer, and an old town packs distinct sights within 150 m of each other
 * (Tangier lost 14 of 30). placeMatching.newPlacesOnly and the Google place ID catch real repeats.
 */
export function cleanGeneratedPois(raw: unknown[], avoid: { name: string }[] = []): GeneratedPoi[] {
  const seenNames = new Set<string>(avoid.map((s) => s.name.toLowerCase()));
  const accepted: GeneratedPoi[] = [];
  for (const item of raw) {
    const poi = item as GeneratedPoi;
    if (!poi || typeof poi.name !== "string" || !poi.name.trim()) continue;
    if (typeof poi.lat !== "number" || typeof poi.lng !== "number" || !Number.isFinite(poi.lat) || !Number.isFinite(poi.lng)) continue;
    const key = poi.name.trim().toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);
    accepted.push({ ...poi, name: poi.name.trim(), category: normalizeCategory(poi.category), tags: Array.isArray(poi.tags) ? poi.tags : [] });
  }
  return accepted;
}

/** One generated place as a row for the sites table. */
export function buildSiteRow(cityId: string, cityName: string, poi: GeneratedPoi) {
  return {
    id: `${cityId}-${slugify(poi.name)}`,
    city_id: cityId,
    name: poi.name,
    name_ar: poi.nameAr || null,
    category: poi.category,
    tags: poi.tags,
    description: poi.description,
    description_ar: poi.descriptionAr || null,
    lat: poi.lat,
    lng: poi.lng,
    map_url: `https://maps.google.com/?q=${encodeURIComponent(poi.name + ", " + cityName)}`,
    source: "ai",
    review_status: "ai_complete",
    must_see: poi.mustSee ?? false,
    duration_minutes: poi.durationMinutes ?? null,
  };
}
