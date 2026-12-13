/**
 * Pre-generates places, activities, travel guide and hero image for the launch cities, using the
 * app's own loaders (ensureCitySites and friends) against a deployed site's functions. A city that
 * already had its generation pass is skipped by those loaders, so re-running only does what's left.
 *
 * Spends real money: about $0.20 per new city (measured on staging, Dec 2026). Every AI call is
 * logged in ai_usage under the device id printed at the start.
 *
 * Run from PowerShell:
 *   $env:PREGEN_TARGET = "staging"        # or "production"
 *   $env:PREGEN_ONLY = "Riyadh,Jeddah"    # optional: only these cities
 *   $env:PREGEN_DRY_RUN = "1"             # optional: list what would run, make no calls
 *   $env:PREGEN_ALLOW_AI_PINS = "1"       # optional: run even without Google place lookup
 *   npx vitest run --config scripts/pregenerate.config.ts
 *
 * Rate limits (plan-agent: 150 calls/hour and 400/day per device, 1,000/day per IP by default)
 * stop a long run partway. The run then stops at the end of the current city and says so; a city
 * cut short isn't marked generated, so the next run picks it up.
 */
import { expect, it, vi } from "vitest";

// Product analytics needs a browser, and a pre-generation run is not user activity anyway.
vi.mock("../src/lib/analytics", () => ({ track: () => {} }));

type City = { name: string; country: string };

// The 50 launch cities agreed in the "Top 50 cities to pre-generate" doc (Dec 2026).
export const LAUNCH_CITIES: City[] = [
  { name: "Riyadh", country: "Saudi Arabia" },
  { name: "Jeddah", country: "Saudi Arabia" },
  { name: "Mecca", country: "Saudi Arabia" },
  { name: "Medina", country: "Saudi Arabia" },
  { name: "AlUla", country: "Saudi Arabia" },
  { name: "Abha", country: "Saudi Arabia" },
  { name: "Dubai", country: "United Arab Emirates" },
  { name: "Abu Dhabi", country: "United Arab Emirates" },
  { name: "Doha", country: "Qatar" },
  { name: "Manama", country: "Bahrain" },
  { name: "Muscat", country: "Oman" },
  { name: "Salalah", country: "Oman" },
  { name: "Amman", country: "Jordan" },
  { name: "Aqaba", country: "Jordan" },
  { name: "Beirut", country: "Lebanon" },
  { name: "Cairo", country: "Egypt" },
  { name: "Sharm El Sheikh", country: "Egypt" },
  { name: "Erbil", country: "Iraq" },
  { name: "Marrakech", country: "Morocco" },
  { name: "Fes", country: "Morocco" },
  { name: "Tunis", country: "Tunisia" },
  { name: "Istanbul", country: "Turkey" },
  { name: "Trabzon", country: "Turkey" },
  { name: "Bursa", country: "Turkey" },
  { name: "Antalya", country: "Turkey" },
  { name: "Cappadocia", country: "Turkey" },
  { name: "Baku", country: "Azerbaijan" },
  { name: "Tbilisi", country: "Georgia" },
  { name: "Batumi", country: "Georgia" },
  { name: "Almaty", country: "Kazakhstan" },
  { name: "Kuala Lumpur", country: "Malaysia" },
  { name: "Langkawi", country: "Malaysia" },
  { name: "Bali", country: "Indonesia" },
  { name: "Bangkok", country: "Thailand" },
  { name: "Phuket", country: "Thailand" },
  { name: "Singapore", country: "Singapore" },
  { name: "Maldives", country: "Maldives" },
  { name: "Tokyo", country: "Japan" },
  { name: "London", country: "United Kingdom" },
  { name: "Paris", country: "France" },
  { name: "Rome", country: "Italy" },
  { name: "Milan", country: "Italy" },
  { name: "Barcelona", country: "Spain" },
  { name: "Madrid", country: "Spain" },
  { name: "Vienna", country: "Austria" },
  { name: "Interlaken", country: "Switzerland" },
  { name: "Zell am See", country: "Austria" },
  { name: "Munich", country: "Germany" },
  { name: "Prague", country: "Czech Republic" },
  { name: "Zanzibar", country: "Tanzania" },
];

const TARGETS: Record<string, string> = {
  staging: "https://staging.battutahuna.com",
  production: "https://battutahuna.com",
};

it("pre-generates the launch cities", async () => {
  const target = process.env.PREGEN_TARGET || "";
  const base = TARGETS[target];
  if (!base) throw new Error(`Set PREGEN_TARGET to one of: ${Object.keys(TARGETS).join(", ")}`);
  const only = (process.env.PREGEN_ONLY || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const cities = only.length ? LAUNCH_CITIES.filter((c) => only.includes(c.name.toLowerCase())) : LAUNCH_CITIES;
  if (only.length) expect(cities.length, "every PREGEN_ONLY name must be in LAUNCH_CITIES").toBe(only.length);

  // The app's modules expect a browser: relative function URLs, localStorage for the device id,
  // window for session events. Point them at the target site.
  const deviceId = `dev-${crypto.randomUUID()}`;
  const store = new Map<string, string>([["bh_device_id", deviceId]]);
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    window: { dispatchEvent: () => true },
  });
  let rateLimited = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" && input.startsWith("/") ? base + input : input;
    const headers = new Headers(init?.headers);
    headers.set("Origin", base);
    const res = await realFetch(url, { ...init, headers });
    if (res.status === 429) rateLimited = true;
    return res;
  };

  const { slugify } = await import("../src/lib/geo");
  const { ensureCitySites } = await import("../src/lib/sites");
  const { ensureCityActivities } = await import("../src/lib/activities");
  const { ensureCityTips } = await import("../src/lib/cityTips");
  const { ensureCityHeroImage } = await import("../src/lib/cityHero");

  console.log(`Target ${target} (${base}), ${cities.length} cities, device ${deviceId}`);

  // Places must get Google's pins, not the AI's: an empty lookup is refused with 400 when the
  // lookup is configured, 503 when GOOGLE_PLACES_KEY isn't set on the target site.
  if (!process.env.PREGEN_DRY_RUN && !process.env.PREGEN_ALLOW_AI_PINS) {
    const probe = await fetch("/.netlify/functions/places-lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ city: "Probe", places: [] }),
    });
    expect(probe.status, "Google place lookup must be configured on the target (or set PREGEN_ALLOW_AI_PINS)").toBe(400);
  }
  if (process.env.PREGEN_DRY_RUN) {
    for (const c of cities) console.log(`would generate ${c.name} (${slugify(c.name)}), ${c.country}`);
    return;
  }

  for (const [i, city] of cities.entries()) {
    const cityId = slugify(city.name);
    const countryId = slugify(city.country);
    const started = Date.now();
    // One at a time, so a city's rows exist before its tips are generated (tips read the city's
    // country from its row).
    const sites = await ensureCitySites(cityId, city.name, countryId, city.country).catch((e) => e as Error);
    const activities = await ensureCityActivities(cityId, city.name, countryId, city.country);
    const tips = await ensureCityTips(cityId, city.name);
    const hero = await ensureCityHeroImage(cityId, city.name, countryId, city.country).catch(() => null);
    const places = sites instanceof Error ? `failed (${sites.message})` : `${sites.length} places`;
    const guide = tips ? Object.keys(tips).filter((k) => !k.endsWith("_ar")).length : 0;
    console.log(
      `${i + 1}/${cities.length} ${city.name}: ${places}, ${activities.length} activities, ` +
        `${guide} guide sections, ${hero ? "hero image" : "no hero image"} (${Math.round((Date.now() - started) / 1000)}s)`,
    );
    if (rateLimited) {
      console.log(`Stopped: rate limited during ${city.name}. Re-run later; cut-short cities are retried.`);
      break;
    }
  }
  // Translation and metadata backfills for already-cached cities run in the background.
  await new Promise((r) => setTimeout(r, 15_000));
});
