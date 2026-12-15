import { activityToCandidate } from "./activities";
import { db } from "./api";
import { normalizeCategory } from "./categories";
import { ensureCityHeroImage } from "./cityHero";
import { ensureCityTips, type CityTips } from "./cityTips";
import { slugify } from "./geo";
import { saveOfflineTrip, siteKey, type OfflineHero, type OfflineTrip } from "./offlineTrips";
import { tripDestinations } from "./trips";
import { resolveWikiThumbnail } from "./useWikiThumbnail";
import type { Activity, Site, Trip } from "./types";

/** Runs the tasks a few at a time, so saving a long trip doesn't flood the network. */
async function inBatches<T>(items: T[], size: number, task: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(task));
}

async function loadPlace(name: string, cityId: string): Promise<Site | null> {
  const site = (await db("getSite", { name, cityId }).catch(() => null)) as Site | null;
  if (site) return { ...site, category: normalizeCategory(site.category) };
  const activity = (await db("getActivity", { name, cityId }).catch(() => null)) as Activity | null;
  return activity ? activityToCandidate(activity) : null;
}

/** Asks the service worker to keep a picture ("place-images" in vite.config.ts). */
function keepPicture(url: string): Promise<unknown> {
  const sameOrigin = url.startsWith("/") || url.startsWith(window.location.origin);
  return fetch(url, sameOrigin ? {} : { mode: "no-cors" }).catch(() => null);
}

/**
 * Saves everything a trip needs without a connection: the plan, each city's guide and picture,
 * each stop's details and picture. Anything that can't be fetched is left out; the trip still
 * opens. Throws only when the device has no room to keep it.
 */
export async function saveTripForOffline(trip: Trip): Promise<OfflineTrip> {
  const destinations = tripDestinations(trip);
  const tips: Record<string, CityTips> = {};
  const heroes: Record<string, OfflineHero | null> = {};
  await Promise.all(
    destinations.map(async (dest) => {
      const [cityTips, hero] = await Promise.all([
        ensureCityTips(dest.cityId, dest.city).catch(() => null),
        ensureCityHeroImage(dest.cityId, dest.city, dest.country ? slugify(dest.country) : undefined, dest.country).catch(() => null),
      ]);
      if (cityTips) tips[dest.cityId] = cityTips;
      heroes[dest.cityId] = hero ? { url: hero.url, creditName: hero.creditName ?? null, creditUrl: hero.creditUrl ?? null } : null;
    }),
  );

  const stops = new Map<string, { name: string; cityId: string; imageUrl: string | null }>();
  for (const day of trip.days) {
    const cityId = day.cityId || slugify(day.city || trip.city);
    for (const slot of day.slots) {
      if (slot._removed) continue;
      stops.set(siteKey(cityId, slot.name), { name: slot.name, cityId, imageUrl: slot.imageUrl ?? null });
    }
  }

  const images: Record<string, string | null> = {};
  const sites: Record<string, Site> = {};
  await inBatches([...stops.entries()], 4, async ([key, stop]) => {
    const [image, site] = await Promise.all([
      stop.imageUrl ? Promise.resolve(stop.imageUrl) : resolveWikiThumbnail(stop.name).catch(() => undefined),
      loadPlace(stop.name, stop.cityId),
    ]);
    if (image !== undefined) images[stop.name] = image;
    if (site) sites[key] = site;
  });

  const pictures = [...Object.values(images), ...Object.values(heroes).map((h) => h?.url ?? null)].filter(
    (url): url is string => Boolean(url),
  );
  await inBatches(pictures, 6, async (url) => {
    await keepPicture(url);
  });

  const record: OfflineTrip = { trip, tips, heroes, images, sites, savedAt: new Date().toISOString() };
  saveOfflineTrip(record);
  return record;
}
