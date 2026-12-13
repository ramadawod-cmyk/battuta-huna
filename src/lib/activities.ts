import { aiTask, db } from "./api";
import { cityAlreadyGenerated, markCityGenerated } from "./cityGeneration";
import { ACTIVITY_TYPES, normalizeActivityType } from "./activityTypes";
import { slugify } from "./geo";
import { track } from "./analytics";
import { nearTheCity, newPlacesOnly } from "./placeMatching";
import { locateWithGoogle } from "./googlePlaces";
import type { Activity, Site } from "./types";

/**
 * Normalizes an Activity into a Site-shaped candidate so it can flow through planItinerary,
 * pickDefaultPlaces, PlaceCard, and the map completely unchanged -- category becomes the
 * activity_type (deliberately NOT run through normalizeCategory, which would misclassify an
 * activity type like "Beach & Swim" onto the unrelated site taxonomy), must_see mirrors must_do,
 * and kind: "activity" is set purely so the UI can show a distinguishing badge.
 */
export function activityToCandidate(activity: Activity): Site {
  return {
    id: activity.id,
    city_id: activity.city_id,
    name: activity.name,
    category: activity.activity_type,
    tags: activity.tags,
    description: activity.description,
    long_description: activity.long_description,
    lat: activity.lat,
    lng: activity.lng,
    map_url: activity.map_url,
    image_url: activity.image_url,
    review_status: activity.review_status,
    source: activity.source,
    must_see: activity.must_do,
    duration_minutes: activity.duration_minutes,
    kind: "activity",
    name_ar: activity.name_ar,
    description_ar: activity.description_ar,
    google_place_id: activity.google_place_id,
    google_location_at: activity.google_location_at,
  };
}

type GeneratedActivity = {
  name: string;
  nameAr: string;
  activityType: string;
  description: string;
  descriptionAr: string;
  tags: string[];
  lat: number;
  lng: number;
  isArea?: boolean;
  areaName?: string | null;
  mustDo?: boolean;
  durationMinutes?: number;
};

function extractJsonArray(text: string): unknown[] {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end === -1 || end < start) {
    throw new Error("AI response did not contain a JSON array");
  }
  return JSON.parse(text.slice(start, end + 1));
}

const BATCH_SIZE = 2;
// One batch per activity type -- unlike sites, activities are inherently sparse (a city has a
// handful of real nightlife districts or beaches, not hundreds of possible landmarks), so there's
// no "hidden gem" repeat pass the way generatePois doubles up on some site categories.
const TARGET_ACTIVITY_COUNT = ACTIVITY_TYPES.length * BATCH_SIZE; // 16

async function generateActivityBatch(
  cityName: string,
  countryName: string,
  activityType: string,
  count: number,
): Promise<GeneratedActivity[]> {
  const text = await aiTask("activityBatch", { city: cityName, country: countryName, activityType, count });
  const items = extractJsonArray(text) as GeneratedActivity[];
  return items.map((item) => ({ ...item, activityType: normalizeActivityType(item.activityType) }));
}

/** Drops any generated item whose name (case-insensitive) is already cached or seen earlier in this batch. */
export function dedupeActivitiesByName(items: GeneratedActivity[], avoid: Activity[] = []): GeneratedActivity[] {
  const seenNames = new Set<string>(avoid.map((a) => a.name.toLowerCase()));
  const accepted: GeneratedActivity[] = [];
  for (const item of items) {
    const key = item.name.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);
    accepted.push(item);
  }
  return accepted;
}

/** Maps one AI-generated activity into the shape the `activities` table stores. */
export function toActivityRow(cityId: string, cityName: string, item: GeneratedActivity): Activity {
  return {
    id: `${cityId}-${slugify(item.name)}`,
    city_id: cityId,
    name: item.name,
    name_ar: item.nameAr || null,
    activity_type: item.activityType,
    description: item.description,
    description_ar: item.descriptionAr || null,
    tags: item.tags,
    lat: item.lat,
    lng: item.lng,
    is_area: item.isArea ?? false,
    area_name: item.areaName || null,
    map_url: `https://maps.google.com/?q=${encodeURIComponent((item.areaName || item.name) + ", " + cityName)}`,
    source: "ai",
    review_status: "ai_complete",
    must_do: item.mustDo ?? false,
    duration_minutes: item.durationMinutes ?? null,
  };
}

/** `avoid` lets a top-up generation skip activities the city already has cached, by name. */
async function generateActivities(
  cityName: string,
  countryName: string,
  avoid: Activity[] = [],
): Promise<{ items: GeneratedActivity[]; failedBatches: number }> {
  const batches = ACTIVITY_TYPES.map((activityType) => generateActivityBatch(cityName, countryName, activityType, BATCH_SIZE));
  const results = await Promise.allSettled(batches);
  const fulfilled = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const failedBatches = results.filter((r) => r.status === "rejected").length;
  return { items: dedupeActivitiesByName(fulfilled, avoid), failedBatches };
}

// As for places: a pass with more failed batches than this isn't marked, so it gets retried.
const MAX_FAILED_ACTIVITY_BATCHES = 2;

/** Drops generated activities far from the city, or the same real place as a cached one or a better new copy. */
function newActivitiesOnly(rows: Activity[], existing: Activity[]): Activity[] {
  const cached = existing.map(activityToCandidate);
  const keepIds = new Set(newPlacesOnly(nearTheCity(rows.map(activityToCandidate), cached), cached).map((c) => c.id));
  return rows.filter((row) => keepIds.has(row.id));
}

/** The distance check again, on Google's coordinates (see the same step in ensureCitySites). */
function nearTheCityOnly(rows: Activity[], existing: Activity[]): Activity[] {
  const keepIds = new Set(nearTheCity(rows.map(activityToCandidate), existing.map(activityToCandidate)).map((c) => c.id));
  return rows.filter((row) => keepIds.has(row.id));
}

/**
 * Cache-first city activities loader, mirroring ensureCitySites: reuse existing Supabase
 * activities for a city if there are enough, generating more (topping up, not replacing) when
 * there aren't. Unlike sites, an empty or sparse result for a given city (e.g. no real beaches in
 * a landlocked city) is an expected outcome, not an error.
 */
export async function ensureCityActivities(
  cityId: string,
  cityName: string,
  countryId: string,
  countryName: string,
): Promise<Activity[]> {
  const [cached, alreadyGenerated] = await Promise.all([
    db("getActivities", { cityId }),
    cityAlreadyGenerated(cityId, "activities"),
  ]);
  const existing: Activity[] = cached || [];
  // Generated at most once per city, even when the pass came back short: a city with few real
  // options for some activity types is expected (see cityGeneration.ts).
  if (existing.length >= TARGET_ACTIVITY_COUNT || alreadyGenerated) {
    backfillActivityTranslations(cityId, cityName, existing);
    return existing.map((a) => ({ ...a, activity_type: normalizeActivityType(a.activity_type) }));
  }

  // Same idempotent upserts ensureCitySites does -- safe to repeat even if that call already ran
  // for this leg, since both use resolution=merge-duplicates.
  await db("upsertCountry", { country: { id: countryId, name: countryName } });
  await db("upsertCity", { city: { id: cityId, name: cityName, country_id: countryId } });

  try {
    const { items, failedBatches } = await generateActivities(cityName, countryName, existing);
    const candidates = newActivitiesOnly(items.map((item) => toActivityRow(cityId, cityName, item)), existing);
    const newActivities = nearTheCityOnly(await locateWithGoogle(candidates, cityName, countryName, existing), existing);

    if (newActivities.length > 0) await db("upsertActivities", { activities: newActivities });
    if (failedBatches <= MAX_FAILED_ACTIVITY_BATCHES) await markCityGenerated(cityId, "activities");
    if (existing.length > 0) backfillActivityTranslations(cityId, cityName, existing);
    track("New City Activities Generated", {
      city_id: cityId,
      success: true,
      activity_count: existing.length + newActivities.length,
      topped_up: existing.length > 0,
    });
    return [...existing, ...newActivities];
  } catch (err) {
    track("New City Activities Generated", {
      city_id: cityId,
      success: false,
      message: err instanceof Error ? err.message : String(err),
    });
    // A failed top-up on a city with some cached activities shouldn't block the trip -- show
    // what's there. A city with zero activities and a failed generation just contributes none,
    // which downstream treats as "no activities for this trip", not an error.
    return existing;
  }
}

/** True for an activity that predates bilingual generation and hasn't been backfilled yet. */
export function needsArabicTranslation(activity: { name_ar?: string | null }): boolean {
  return !activity.name_ar;
}

type ActivityTranslation = { name: string; nameAr: string; descriptionAr: string };

const TRANSLATION_BATCH_SIZE = 8;

async function translateActivityBatch(cityName: string, activities: Activity[]): Promise<ActivityTranslation[]> {
  const items = activities.map((a) => ({ name: a.name, description: a.description }));
  const text = await aiTask("translateActivities", { city: cityName, items });
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end === -1) throw new Error("AI response did not contain a JSON array");
  return JSON.parse(text.slice(start, end + 1)) as ActivityTranslation[];
}

/**
 * Best-effort, fire-and-forget backfill for activities cached before bilingual content existed --
 * same shape as sites.ts's backfillSiteTranslations. Runs whenever a city with "enough" cached
 * activities is visited, not as a one-time mass migration (see ARABIC-LOCALIZATION-PLAN.md
 * decision 9).
 */
async function backfillActivityTranslations(cityId: string, cityName: string, activities: Activity[]): Promise<void> {
  const stale = activities.filter(needsArabicTranslation);
  if (stale.length === 0) return;

  const batches: Activity[][] = [];
  for (let i = 0; i < stale.length; i += TRANSLATION_BATCH_SIZE) batches.push(stale.slice(i, i + TRANSLATION_BATCH_SIZE));

  const results = await Promise.allSettled(batches.map((batch) => translateActivityBatch(cityName, batch)));
  const patches: Promise<unknown>[] = [];
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const translation of result.value) {
      patches.push(
        db("saveActivityTranslation", {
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
