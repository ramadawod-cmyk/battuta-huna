import { aiTask } from "./api";
import type { Site } from "./types";

/**
 * Narrowly-scoped AI pass over the auto-build candidate pool: flags only places that are
 * *clearly* unsuitable given who's traveling (e.g. an adult nightlife venue when the trip
 * includes toddlers), so the default selection doesn't hand a family trip the same generic pool
 * it would hand anyone else. Deliberately conservative -- sites have no structured age-rating, so
 * this reasons from each candidate's existing name/category/description, the same way
 * SwapPanel.tsx's rankByQuery reasons about relevance from the same fields. Never applied to a
 * user's own manual picks in browse mode -- only to the default auto-build selection, and only
 * when the traveller actually gave family details.
 */
export async function filterUnsuitableForFamily(familyNotes: string, sites: Site[]): Promise<string[]> {
  const trimmed = familyNotes.trim();
  if (!trimmed || sites.length === 0) return [];

  const candidates = sites.map((s) => ({ name: s.name, category: s.category, description: s.description }));
  try {
    const text = await aiTask("familyFilter", { familyNotes: trimmed.slice(0, 1000), candidates });
    const start = text.indexOf("[");
    const end = text.lastIndexOf("]");
    if (start === -1 || end === -1) return [];
    const parsed = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export type PlaceMatches = { duplicates: string[][]; requested: string[] };

/**
 * AI backup for placeMatching.ts: same-place duplicates under different names, and the places the
 * traveller's notes ask for. Best-effort -- any failure just means the free name matching alone
 * applies. Names not in `sites` are dropped so the model can't add places.
 */
export async function matchPlacesWithAi(cityName: string, notes: string, sites: Site[]): Promise<PlaceMatches> {
  const empty: PlaceMatches = { duplicates: [], requested: [] };
  if (sites.length < 2) return empty;
  const known = new Set(sites.map((s) => s.name));
  const candidates = sites.slice(0, 200).map((s) => ({ name: s.name, category: s.category }));
  try {
    const text = await aiTask("matchPlaces", { city: cityName, notes: notes.trim().slice(0, 1000), candidates });
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end === -1) return empty;
    const parsed = JSON.parse(text.slice(start, end + 1));
    const names = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && known.has(n)) : [];
    const duplicates = Array.isArray(parsed.duplicates)
      ? parsed.duplicates.map(names).filter((g: string[]) => g.length >= 2)
      : [];
    return { duplicates, requested: names(parsed.requested) };
  } catch {
    return empty;
  }
}
