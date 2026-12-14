import { aiTask, db } from "./api";
import { cityAlreadyGenerated } from "./cityGeneration";
import { generateCityPlaces } from "./generationJobs";
import { extractJsonArray, type GeneratedPoi } from "./poiRows";
import type { PoiFocusMode } from "./ai/tasks";
import { normalizeCategory } from "./categories";
import { track } from "./analytics";
import type { Site } from "./types";

// Shared with the place-generation job (poiRows.ts); sitesPreview.ts still builds rows here.
export { buildSiteRow, isNearDuplicate, NEAR_DUPLICATE_METERS, type GeneratedPoi } from "./poiRows";

// For the small in-browser batches sitesPreview.ts still makes. Netlify Functions hard-cap synchronous execution at 10s on this project's plan, regardless of
// the 30s configured in netlify.toml (that setting only takes effect on paid plans). Batches of 4
// measured ~7s under the original 6-field POI schema — but asking each POI for mustSee and
// durationMinutes too (more output per item) pushed that toward 6.4-7.3s, and a real Paris
// generation silently lost 2 of 5 batches to it (Promise.allSettled below drops failures with no
// retry), producing only 12 candidate places for what should've been ~20+. Re-measured directly
// against the Anthropic API with the current (8-field) schema: 3-item batches ran 5.7-7.2s (still
// too close to the cap for comfort), 2-item batches ran a consistent 3.6-4.0s — a real margin.
export const BATCH_SIZE = 2;

/** One batch of places: a category's highlights or hidden gems, or (`focus: "top"`, no category) the city's top sights. */
export async function generatePoiBatch(
  cityName: string,
  countryName: string,
  focus: PoiFocusMode,
  category: string | null,
  count: number,
): Promise<GeneratedPoi[]> {
  const text = await aiTask("poiBatch", { city: cityName, country: countryName, focus, category, count });
  const pois = extractJsonArray(text) as GeneratedPoi[];
  return pois.map((poi) => ({ ...poi, category: normalizeCategory(poi.category) }));
}

// Below this many cached places, a multi-day trip runs out of candidates partway through and later
// days come back sparse or empty (a real 6-day trip against a city stuck at 12 cached sites did
// exactly that). Cities under the target get topped up with a fresh generation pass on next visit.
const TARGET_SITE_COUNT = 24;

/**
 * Cache-first city POI loader, mirroring the legacy PWA's `ensureCitySites`: reuse existing
 * Supabase sites for a city if there are enough of them, generating more (topping up, not
 * replacing) when there aren't.
 */
export async function ensureCitySites(
  cityId: string,
  cityName: string,
  countryId: string,
  countryName: string,
): Promise<Site[]> {
  const [cached, alreadyGenerated] = await Promise.all([
    db("getSites", { cityId }),
    cityAlreadyGenerated(cityId, "sites"),
  ]);
  const existing: Site[] = cached || [];
  // Topped up at most once: a city that already had its generation pass keeps what it has, even
  // below the target (see cityGeneration.ts).
  if (existing.length >= TARGET_SITE_COUNT || (alreadyGenerated && existing.length > 0)) {
    backfillSiteMeta(cityId, cityName, existing);
    backfillSiteTranslations(cityId, cityName, existing);
    // Normalize category for display/filtering only — don't rewrite existing DB rows just for this.
    return existing.map((site) => ({ ...site, category: normalizeCategory(site.category) }));
  }

  try {
    // Generated on the server as a background job, in one AI call so the list has no repeats; the
    // job then checks the places on Google and saves them (netlify/functions/city-places-*.ts).
    await generateCityPlaces({ cityId, city: cityName, countryId, country: countryName });
    const all: Site[] = (await db("getSites", { cityId })) || [];
    const known = new Set(existing.map((s) => s.id));
    const newSites = all.filter((s) => !known.has(s.id));
    if (all.length === 0) throw new Error("Couldn't generate any points of interest for this city.");
    if (existing.length > 0) {
      backfillSiteMeta(cityId, cityName, existing);
      backfillSiteTranslations(cityId, cityName, existing);
    }
    track("New City Cold Start", {
      city_id: cityId,
      source: "ai_generated",
      success: true,
      place_count: existing.length + newSites.length,
      topped_up: existing.length > 0,
    });
    return all.map((site) => ({ ...site, category: normalizeCategory(site.category) }));
  } catch (err) {
    track("New City Cold Start", {
      city_id: cityId,
      source: "ai_generated",
      success: false,
      message: err instanceof Error ? err.message : String(err),
    });
    // A failed top-up on a city that already has *some* cached places shouldn't block the whole
    // flow — show what's there rather than erroring out a trip that could otherwise proceed.
    if (existing.length > 0) return existing.map((site) => ({ ...site, category: normalizeCategory(site.category) }));
    throw err;
  }
}

type SiteMeta = { name: string; mustSee: boolean; durationMinutes: number };

const META_BATCH_SIZE = 8;

async function classifySiteMetaBatch(cityName: string, sites: Site[]): Promise<SiteMeta[]> {
  const items = sites.map((s) => ({ name: s.name, category: s.category, description: s.description }));
  const text = await aiTask("classifySites", { city: cityName, items });
  return extractJsonArray(text) as SiteMeta[];
}

/**
 * Best-effort, fire-and-forget classification for sites cached before must_see/duration_minutes
 * existed. Never awaited by callers — failures are swallowed, same as SiteDetail's long-description
 * backfill, since the UI already has sensible fallback defaults (getDurationMinutes) in the meantime.
 */
async function backfillSiteMeta(cityId: string, cityName: string, sites: Site[]): Promise<void> {
  const stale = sites.filter((s) => s.duration_minutes == null);
  if (stale.length === 0) return;

  const batches: Site[][] = [];
  for (let i = 0; i < stale.length; i += META_BATCH_SIZE) batches.push(stale.slice(i, i + META_BATCH_SIZE));

  const results = await Promise.allSettled(batches.map((batch) => classifySiteMetaBatch(cityName, batch)));
  const patches: Promise<unknown>[] = [];
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const meta of result.value) {
      patches.push(
        db("saveSiteMeta", { name: meta.name, cityId, mustSee: !!meta.mustSee, durationMinutes: meta.durationMinutes }).catch(
          () => {},
        ),
      );
    }
  }
  await Promise.allSettled(patches);
}

/** True for a site that predates bilingual generation and hasn't been backfilled yet. */
export function needsArabicTranslation(site: { name_ar?: string | null }): boolean {
  return !site.name_ar;
}

type SiteTranslation = { name: string; nameAr: string; descriptionAr: string };

const TRANSLATION_BATCH_SIZE = 8;

async function translateSiteBatch(cityName: string, sites: Site[]): Promise<SiteTranslation[]> {
  const items = sites.map((s) => ({ name: s.name, description: s.description }));
  const text = await aiTask("translateSites", { city: cityName, items });
  return extractJsonArray(text) as SiteTranslation[];
}

/**
 * Best-effort, fire-and-forget backfill for sites cached before bilingual content existed. Same
 * shape as backfillSiteMeta -- never awaited by callers, failures are swallowed. Runs whenever a
 * city with "enough" cached sites is visited, not as a one-time mass migration (see
 * ARABIC-LOCALIZATION-PLAN.md decision 9): a city nobody revisits stays English-only indefinitely,
 * which is an accepted eventual-consistency tradeoff, not a bug.
 */
async function backfillSiteTranslations(cityId: string, cityName: string, sites: Site[]): Promise<void> {
  const stale = sites.filter(needsArabicTranslation);
  if (stale.length === 0) return;

  const batches: Site[][] = [];
  for (let i = 0; i < stale.length; i += TRANSLATION_BATCH_SIZE) batches.push(stale.slice(i, i + TRANSLATION_BATCH_SIZE));

  const results = await Promise.allSettled(batches.map((batch) => translateSiteBatch(cityName, batch)));
  const patches: Promise<unknown>[] = [];
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const translation of result.value) {
      patches.push(
        db("saveSiteTranslation", {
          name: translation.name,
          cityId,
          nameAr: translation.nameAr,
          descriptionAr: translation.descriptionAr,
        }).catch(() => {}),
      );
    }
  }
  await Promise.allSettled(patches);
}
