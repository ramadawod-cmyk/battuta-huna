import type { CityTips } from "./cityTips";
import type { Site, Trip } from "./types";

/*
 * Trips saved on this device for use without a connection (M5). Each saved trip keeps the plan,
 * its travel guide, its city pictures, its places' details and which picture each stop shows; the
 * pictures themselves are kept by the service worker (vite.config.ts, "place-images"). The app's
 * own files are always kept by the service worker, so a saved trip opens in airplane mode.
 *
 * Kept in localStorage: a trip with its guide and places is a few hundred KB at most.
 */

export type OfflineHero = { url: string; creditName: string | null; creditUrl: string | null };

export type OfflineTrip = {
  trip: Trip;
  tips: Record<string, CityTips>;
  heroes: Record<string, OfflineHero | null>;
  /** The picture each stop shows, by place name (null: none found). */
  images: Record<string, string | null>;
  /** Place details by `${cityId}|${name}`. */
  sites: Record<string, Site>;
  savedAt: string;
};

const INDEX_KEY = "bh_offline_trips";
const tripKey = (id: string) => `bh_offline_trip_${id}`;

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function savedTripIds(): string[] {
  const ids = readJson<string[]>(INDEX_KEY);
  return Array.isArray(ids) ? ids : [];
}

export function isSavedOffline(tripId: string): boolean {
  return savedTripIds().includes(tripId);
}

export function loadOfflineTrip(tripId: string): OfflineTrip | null {
  return readJson<OfflineTrip>(tripKey(tripId));
}

export function listOfflineTrips(): OfflineTrip[] {
  return savedTripIds()
    .map(loadOfflineTrip)
    .filter((t): t is OfflineTrip => t !== null);
}

/** Saves (or replaces) a trip's offline copy. Throws when the device has no room left. */
export function saveOfflineTrip(record: OfflineTrip): void {
  localStorage.setItem(tripKey(record.trip.id), JSON.stringify(record));
  const ids = savedTripIds().filter((id) => id !== record.trip.id);
  localStorage.setItem(INDEX_KEY, JSON.stringify([record.trip.id, ...ids]));
}

/** Keeps a saved copy in step with the latest plan, after the planner or the chat changed it. */
export function refreshOfflineTrip(trip: Trip): void {
  const saved = loadOfflineTrip(trip.id);
  if (!saved) return;
  try {
    saveOfflineTrip({ ...saved, trip });
  } catch {
    // No room to update; the older copy stays.
  }
}

export function removeOfflineTrip(tripId: string): void {
  localStorage.removeItem(tripKey(tripId));
  localStorage.setItem(INDEX_KEY, JSON.stringify(savedTripIds().filter((id) => id !== tripId)));
}

export function siteKey(cityId: string, name: string): string {
  return `${cityId}|${name}`;
}

function findInSaved<T>(pick: (record: OfflineTrip) => T | null | undefined): T | null {
  for (const record of listOfflineTrips()) {
    const found = pick(record);
    if (found !== undefined && found !== null) return found;
  }
  return null;
}

export const offlineTips = (cityId: string) => findInSaved((r) => r.tips[cityId]);
export const offlineHero = (cityId: string) => findInSaved((r) => r.heroes[cityId]);
export const offlineSite = (name: string, cityId: string) => findInSaved((r) => r.sites[siteKey(cityId, name)]);
/** The picture saved for a place: a URL, null when none was found, undefined when not saved. */
export function offlineImage(title: string): string | null | undefined {
  for (const record of listOfflineTrips()) {
    if (title in record.images) return record.images[title];
  }
  return undefined;
}

export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}
