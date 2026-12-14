import { haversineMeters } from "./distance";
import type { Site } from "./types";

/*
 * Deterministic clean-up of a city's candidate places before the default selection and the
 * scheduler see them. Place and activity generation run as independent parallel batches, so the
 * same real place regularly comes back several times under slightly different names ("Trabzon
 * Castle" and "Trabzon Castle (İçkale)", "Uzungöl" and "Uzungöl Lake", "Sumela" and "Sümela"),
 * sometimes with coordinates far enough apart that the 150 m check in sites.ts misses it. The AI
 * "matchPlaces" task catches what this can't (a different-language name such as "Ayasofya" for
 * "Hagia Sophia"); this handles the common cases for free.
 */

const STOPWORDS = new Set(["the", "of", "a", "an", "and", "at", "in", "on", "de", "la", "el", "al", "le", "du", "di"]);

// Generic words that don't identify a place on their own -- a request for "the lake" shouldn't
// pin every lake, and two places sharing only these words aren't the same place.
const GENERIC = new Set([
  "lake", "museum", "park", "national", "street", "church", "mosque", "palace", "castle", "beach",
  "market", "bazaar", "square", "old", "town", "city", "center", "centre", "view", "viewpoint",
  "garden", "gardens", "walk", "tour", "district", "village", "valley", "river", "tower", "gate",
  "house", "hill", "bridge", "fort", "fortress", "monastery", "temple", "cathedral", "trip", "day",
]);

function stripDiacritics(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i")
    .replace(/ß/g, "ss");
}

function normalizeArabic(text: string): string {
  return text
    .replace(/[ً-ٰٟـ]/g, "") // harakat, dagger alef, tatweel
    .replace(/[إأآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}

/** Lower-cased, accent-free word tokens of a name, without parentheticals or filler words. */
export function nameTokens(name: string): string[] {
  const cleaned = normalizeArabic(stripDiacritics(name.toLowerCase()))
    .replace(/\([^)]*\)/g, " ")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ");
  return cleaned.split(" ").filter((t) => t && !STOPWORDS.has(t));
}

function isSubset(a: string[], b: Set<string>): boolean {
  return a.length > 0 && a.every((t) => b.has(t));
}

function hasDistinctiveToken(tokens: string[]): boolean {
  return tokens.some((t) => !GENERIC.has(t) && t.length >= 3);
}

const SAME_NAME_RADIUS_METERS = 3000;

/** True when two candidates are almost certainly the same real place. */
export function isSamePlace(a: Site, b: Site): boolean {
  const dist = haversineMeters(a.lat, a.lng, b.lat, b.lng);
  const aTokens = nameTokens(a.name);
  const bTokens = nameTokens(b.name);
  const sameName = aTokens.join(" ") === bTokens.join(" ") && aTokens.length > 0;
  if (sameName) return true;
  // Distance alone is never enough: generated coordinates are often copied between neighbouring
  // places (Trabzon's covered bazaar and a hamam came back with identical lat/lng).
  if (dist > SAME_NAME_RADIUS_METERS) return false;
  const [shorter, longer] = aTokens.length <= bTokens.length ? [aTokens, bTokens] : [bTokens, aTokens];
  return hasDistinctiveToken(shorter) && isSubset(shorter, new Set(longer));
}

/** Higher is the better copy to keep: must-see, then a place over an activity, then the shorter (more canonical) name. */
function keepScore(site: Site): number {
  return (site.must_see ? 1000 : 0) + (site.kind === "activity" ? 0 : 100) - Math.min(site.name.length, 99);
}

/**
 * Collapses duplicate candidates, keeping one copy of each real place. `extraGroups` are
 * duplicate groups found elsewhere (the AI matchPlaces task); names not in `sites` are ignored.
 */
export function dedupePlaces(sites: Site[], extraGroups: string[][] = []): Site[] {
  const ordered = [...sites].sort((a, b) => keepScore(b) - keepScore(a));
  const kept: Site[] = [];
  const dropped = new Set<string>();

  // AI groups first: keep the best-scoring member of each, drop the rest.
  for (const group of extraGroups) {
    const members = ordered.filter((s) => group.includes(s.name));
    for (const extra of members.slice(1)) dropped.add(extra.name);
  }

  for (const site of ordered) {
    if (dropped.has(site.name)) continue;
    if (kept.some((k) => k.city_id === site.city_id && isSamePlace(k, site))) continue;
    kept.push(site);
  }
  // Preserve the caller's original order for everything kept.
  const keptNames = new Set(kept.map((s) => s.name));
  return sites.filter((s) => keptNames.has(s.name));
}

const MAX_KM_FROM_CITY = 150;
const MAX_KM_FROM_CITY_DAY_TRIP = 250;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The items of `incoming` within reach of the city: at most 150 km from it (250 km for a day
 * trip), and with real coordinates. Asked for a fixed number per category, the AI filled Riyadh's
 * with famous Saudi places elsewhere (Asir National Park, 841 km; Ithra in Dhahran, 388 km). The
 * city's position is the median of all its known places, so a few wrong ones can't move it.
 */
export function nearTheCity<T extends Site>(incoming: T[], existing: Site[]): T[] {
  const located = (s: Site) => Number.isFinite(s.lat) && Number.isFinite(s.lng);
  const all = [...existing, ...incoming].filter(located);
  if (all.length < 3) return incoming.filter(located);
  const lat = median(all.map((s) => s.lat));
  const lng = median(all.map((s) => s.lng));
  return incoming.filter((s) => {
    if (!located(s)) return false;
    const limitKm = s.category === "Day Trip" ? MAX_KM_FROM_CITY_DAY_TRIP : MAX_KM_FROM_CITY;
    return haversineMeters(lat, lng, s.lat, s.lng) <= limitKm * 1000;
  });
}

/**
 * The items of `incoming` that are not the same real place as anything in `existing`, or as a
 * better copy elsewhere in `incoming` (same rules and preference as dedupePlaces). Used before
 * saving generated places and activities, so duplicates never reach the database: parallel
 * batches don't see each other's picks, and Trabzon came back with seven Uzungöl entries.
 */
export function newPlacesOnly<T extends Site>(incoming: T[], existing: Site[]): T[] {
  const seen: Site[] = [...existing];
  const kept = new Set<T>();
  for (const item of [...incoming].sort((a, b) => keepScore(b) - keepScore(a))) {
    if (seen.some((s) => isSamePlace(s, item))) continue;
    seen.push(item);
    kept.add(item);
  }
  return incoming.filter((item) => kept.has(item));
}

/**
 * Names of candidates the traveller explicitly asked for in their free-text notes ("want to see
 * Uzungol lake"): every distinctive word of the place's English or Arabic name appears in the
 * notes. Deliberately conservative -- generic words alone ("the castle") never match.
 */
export function matchRequestedPlaces(sites: Site[], notes: string): Set<string> {
  const noteTokens = new Set(nameTokens(notes));
  const matched = new Set<string>();
  if (noteTokens.size === 0) return matched;
  for (const site of sites) {
    for (const name of [site.name, site.name_ar]) {
      if (!name) continue;
      const tokens = nameTokens(name);
      const distinctive = tokens.filter((t) => !GENERIC.has(t));
      if (distinctive.length > 0 && hasDistinctiveToken(distinctive) && isSubset(distinctive, noteTokens)) {
        matched.add(site.name);
        break;
      }
    }
  }
  return matched;
}
