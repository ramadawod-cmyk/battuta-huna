/**
 * One-off: looks up on Google every saved place and activity that has no Google place ID yet
 * (cities generated before Google lookups existed), so new trips there get Google's pins and
 * place cards. Places Google can't find, reports closed, or matches doubtfully are left exactly
 * as they are and listed at the end for review -- nothing is deleted.
 *
 * Costs Google lookups (Text Search Pro: 5,000 free a month, then $32 per 1,000), no AI calls.
 * Each is logged in ai_usage as task 'placesLookup' under the device id printed at the start.
 *
 * Run from PowerShell:
 *   $env:LOCATE_TARGET = "staging"        # or "production"
 *   $env:LOCATE_ONLY = "trabzon,istanbul" # optional: only these city ids
 *   $env:LOCATE_DRY_RUN = "1"             # optional: count what would be looked up, no lookups
 *   npx vitest run --config scripts/locate-saved-places.config.ts --reporter=verbose --silent=false
 */
import { expect, it, vi } from "vitest";

vi.mock("../src/lib/analytics", () => ({ track: () => {} }));

const TARGETS: Record<string, string> = {
  staging: "https://staging.battutahuna.com",
  production: "https://battutahuna.com",
};

type CityRow = { id: string; name: string; country_id?: string | null };

/** "saudi-arabia" -> "Saudi Arabia": good enough as the country part of a Google text query. */
function countryName(countryId: string | null | undefined): string {
  return (countryId || "").split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

it("looks up saved places on Google", async () => {
  const target = process.env.LOCATE_TARGET || "";
  const base = TARGETS[target];
  if (!base) throw new Error(`Set LOCATE_TARGET to one of: ${Object.keys(TARGETS).join(", ")}`);
  const only = (process.env.LOCATE_ONLY || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const dryRun = !!process.env.LOCATE_DRY_RUN;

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

  const { db } = await import("../src/lib/api");
  const { classifyLookups, lookUpOnGoogle } = await import("../src/lib/googlePlaces");
  type Row = { id: string; name: string; lat: number; lng: number; google_place_id?: string | null } & Record<string, unknown>;

  const probe = await fetch("/.netlify/functions/places-lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ city: "Probe", places: [] }),
  });
  expect(probe.status, "Google place lookup must be configured on the target").toBe(400);

  const allCities = ((await db("getCities", {})) || []) as CityRow[];
  const cities = only.length ? allCities.filter((c) => only.includes(c.id)) : allCities;
  if (only.length) expect(cities.length, "every LOCATE_ONLY id must be a city").toBe(only.length);
  console.log(`Target ${target} (${base}), ${cities.length} cities, device ${deviceId}${dryRun ? ", dry run" : ""}`);

  const review: string[] = [];
  const totals = { looked_up: 0, located: 0, not_found: 0, closed: 0, doubtful: 0, failed: 0, duplicate: 0 };

  for (const city of cities) {
    const country = countryName(city.country_id);
    const [sites, activities] = await Promise.all([
      db("getSites", { cityId: city.id }) as Promise<Row[] | null>,
      db("getActivities", { cityId: city.id }) as Promise<Row[] | null>,
    ]);
    for (const [table, all] of [["sites", sites || []], ["activities", activities || []]] as const) {
      const todo = all.filter((r) => !r.google_place_id);
      if (todo.length === 0) continue;
      if (dryRun) {
        console.log(`would look up ${todo.length} ${table} in ${city.name}`);
        totals.looked_up += todo.length;
        continue;
      }
      const known = new Set(all.map((r) => r.google_place_id).filter((id): id is string => !!id));
      const outcomes = classifyLookups(todo, await lookUpOnGoogle(todo, city.name, country), known);
      totals.looked_up += todo.length;
      const located = outcomes.filter((o) => o.kind === "located").map((o) => o.row);
      if (located.length > 0) {
        await db(table === "sites" ? "upsertSites" : "upsertActivities", { [table]: located });
      }
      for (const o of outcomes) {
        totals[o.kind]++;
        if (o.kind !== "located") review.push(`${o.kind.padEnd(9)} ${city.name} / ${table}: ${o.row.name}`);
      }
      console.log(`${city.name} ${table}: ${located.length}/${todo.length} located`);
      if (rateLimited) break;
    }
    if (rateLimited) {
      console.log(`Stopped: rate limited during ${city.name}. Re-run later; located places are skipped.`);
      break;
    }
  }

  console.log(`\nTotals: ${JSON.stringify(totals)}`);
  if (review.length) console.log(`\nLeft unchanged, for review:\n${review.join("\n")}`);
});
