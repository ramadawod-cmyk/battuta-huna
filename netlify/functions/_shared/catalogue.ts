import { supabaseRest } from "./supabase";
import type { Site } from "../../../src/lib/types";

/*
 * The saved places (sites and activities) for a trip's cities, in the Site shape the itinerary is
 * built from. Battuta can add only these to a trip from the chat, and the chat's place cards look
 * names up here before asking Google.
 */

const SITE_FIELDS = "id,city_id,name,name_ar,category,tags,description,description_ar,lat,lng,map_url,image_url,duration_minutes,google_place_id";
const ACTIVITY_FIELDS = "id,city_id,name,name_ar,activity_type,tags,description,description_ar,lat,lng,map_url,image_url,duration_minutes,google_place_id";

/** The city names of a trip: trips.city may list several, comma-separated. */
export function tripCities(city: string | null): string[] {
  return (city || "").split(",").map((c) => c.trim()).filter(Boolean);
}

export async function loadCatalogue(cities: string[]): Promise<Site[]> {
  if (cities.length === 0) return [];
  const list = cities.map((c) => `"${c.replace(/["\\]/g, "")}"`).join(",");
  const cityRes = await supabaseRest(`cities?name=in.(${encodeURIComponent(list)})&select=id`, { method: "GET" });
  if (!cityRes || !cityRes.ok) throw new Error(`Loading cities failed: ${cityRes?.status}`);
  const ids = ((await cityRes.json()) as { id: unknown }[])
    .map((c) => c.id)
    // City ids are slugs ("dubai"); anything else is left out rather than put in a URL.
    .filter((id): id is string => typeof id === "string" && /^[a-z0-9_-]{1,100}$/i.test(id));
  if (ids.length === 0) return [];
  const inIds = `city_id=in.(${encodeURIComponent(ids.map((id) => `"${id}"`).join(","))})`;
  const [sitesRes, activitiesRes] = await Promise.all([
    supabaseRest(`sites?${inIds}&select=${SITE_FIELDS}&order=name`, { method: "GET" }),
    supabaseRest(`activities?${inIds}&select=${ACTIVITY_FIELDS}&order=name`, { method: "GET" }),
  ]);
  if (!sitesRes || !sitesRes.ok) throw new Error(`Loading sites failed: ${sitesRes?.status}`);
  const sites = (await sitesRes.json()) as Site[];
  const activities =
    activitiesRes && activitiesRes.ok
      ? ((await activitiesRes.json()) as (Omit<Site, "category"> & { activity_type: string })[]).map(
          ({ activity_type, ...a }): Site => ({ ...a, category: activity_type, kind: "activity" }),
        )
      : [];
  // Sites first, so a site wins over an activity of the same name.
  return [...sites, ...activities];
}
