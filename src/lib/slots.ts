import { getDurationMinutes } from "./categories";
import type { Site, TripSlot } from "./types";

/* Building trip stops from saved places: shared by the itinerary planner and trip chat edits. */

/** Minutes after midnight as a displayed time, "2:30 PM". */
export function formatClockTime(totalMinutes: number): string {
  const clamped = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const hour24 = Math.floor(clamped / 60);
  const minute = clamped % 60;
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minute.toString().padStart(2, "0")} ${period}`;
}

/** A saved place as a stop on the trip at the given displayed time. */
export function siteToSlot(site: Site, time: string): TripSlot {
  return {
    time,
    name: site.name,
    description: site.description,
    category: site.category,
    tags: site.tags || [],
    lat: site.lat,
    lng: site.lng,
    mapUrl: site.map_url || `https://maps.google.com/?q=${encodeURIComponent(site.name)}`,
    durationMinutes: getDurationMinutes(site),
    kind: site.kind,
    // Snapshotted here, not looked up live -- see the note on TripSlot.nameAr in types.ts.
    nameAr: site.name_ar,
    descriptionAr: site.description_ar,
    imageUrl: site.image_url ?? null,
    placeId: site.google_place_id ?? null,
  };
}
