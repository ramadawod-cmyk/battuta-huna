import { describe, expect, it } from "vitest";
import { dedupePlaces, isSamePlace, matchRequestedPlaces, nameTokens } from "./placeMatching";
import type { Site } from "./types";

function place(name: string, lat: number, lng: number, extra: Partial<Site> = {}): Site {
  return { id: name, city_id: "trabzon", name, category: "Sightseeing", tags: [], description: "", lat, lng, must_see: false, ...extra };
}

// Real candidates generated for Trabzon on staging (coordinates as generated).
const TRABZON: Site[] = [
  place("Hagia Sophia of Trabzon", 41.0022, 39.7178, { must_see: true }),
  place("Ayasofya Museum of Trabzon", 41.0022, 39.6553, { must_see: true }),
  place("Trabzon Castle", 41.0054, 39.723, { must_see: true }),
  place("Trabzon Castle (İçkale)", 41.0054, 39.7178),
  place("Trabzon Museum", 41.0028, 39.7195),
  place("Sümela Monastery", 40.6931, 39.6594, { must_see: true }),
  place("Sumela Monastery", 40.6922, 39.6572, { kind: "activity", category: "Day Trip", must_see: true }),
  place("Altındere National Park", 40.6923, 39.6611, { must_see: true }),
  place("Altındere Valley National Park Hike", 40.6931, 39.6617, { kind: "activity" }),
  place("Uzungöl", 40.6218, 40.2797, { must_see: true, name_ar: "أوزنجول" }),
  place("Uzungöl Lake", 40.6181, 40.2953, { must_see: true }),
  place("Uzungöl Lake", 40.6189, 40.2906, { kind: "activity", category: "Day Trip" }),
  place("Uzungöl Nature Walk", 40.6219, 40.2958, { kind: "activity", must_see: true }),
  place("Uzungöl Village Viewpoint", 40.6181, 40.2983, { must_see: true }),
  place("Trabzon Covered Bazaar", 41.0053, 39.723, { kind: "activity", category: "Shopping" }),
  place("Turkish Hamam at Tabakhane", 41.0053, 39.723, { kind: "activity", category: "Wellness & Relaxation" }),
  place("Uzun Sokak Bar Street", 41.0027, 39.7178, { kind: "activity", category: "Nightlife & Drinks" }),
  place("Uzun Sokak Shopping Street", 41.0048, 39.7195, { kind: "activity", category: "Shopping" }),
];

describe("nameTokens", () => {
  it("drops accents, Turkish dotless i, parentheticals and filler words", () => {
    expect(nameTokens("Trabzon Castle (İçkale)")).toEqual(["trabzon", "castle"]);
    expect(nameTokens("Sümela Monastery")).toEqual(nameTokens("Sumela Monastery"));
    expect(nameTokens("Altındere")).toEqual(["altindere"]);
    expect(nameTokens("Hagia Sophia of Trabzon")).toEqual(["hagia", "sophia", "trabzon"]);
  });
});

describe("dedupePlaces", () => {
  const kept = dedupePlaces(TRABZON).map((s) => s.name);

  it("collapses spelling and naming variants of the same place", () => {
    expect(kept.filter((n) => n.startsWith("Trabzon Castle"))).toEqual(["Trabzon Castle"]);
    expect(kept.filter((n) => /s[uü]mela/i.test(n))).toHaveLength(1);
    expect(kept.filter((n) => n.startsWith("Altındere"))).toEqual(["Altındere National Park"]);
  });

  it("keeps one Uzungöl, preferring the must-see place with the plainest name", () => {
    expect(kept.filter((n) => n.startsWith("Uzungöl"))).toEqual(["Uzungöl"]);
  });

  it("never merges different places just because their coordinates match", () => {
    expect(kept).toContain("Trabzon Covered Bazaar");
    expect(kept).toContain("Turkish Hamam at Tabakhane");
    expect(kept).toContain("Uzun Sokak Bar Street");
    expect(kept).toContain("Uzun Sokak Shopping Street");
    expect(kept).toContain("Trabzon Museum");
  });

  it("needs the AI groups for a different-language name", () => {
    expect(kept).toContain("Ayasofya Museum of Trabzon");
    const withAi = dedupePlaces(TRABZON, [["Ayasofya Museum of Trabzon", "Hagia Sophia of Trabzon"]]).map((s) => s.name);
    expect(withAi).toContain("Hagia Sophia of Trabzon");
    expect(withAi).not.toContain("Ayasofya Museum of Trabzon");
  });

  it("ignores AI groups naming places that aren't candidates", () => {
    expect(dedupePlaces(TRABZON, [["Invented Place", "Trabzon Museum"]]).map((s) => s.name)).toContain("Trabzon Museum");
  });

  it("doesn't merge same-named places far apart", () => {
    expect(isSamePlace(place("Old Mosque", 41, 39), place("Old Mosque Museum", 42, 40))).toBe(false);
  });
});

describe("matchRequestedPlaces", () => {
  const pool = dedupePlaces(TRABZON);

  it("matches a request typed without accents", () => {
    expect([...matchRequestedPlaces(pool, "Uzungol lake")]).toEqual(["Uzungöl"]);
  });

  it("matches the Arabic name", () => {
    expect([...matchRequestedPlaces(pool, "أريد زيارة أوزنجول")]).toEqual(["Uzungöl"]);
  });

  it("never matches on generic words alone, or on nothing specific", () => {
    expect(matchRequestedPlaces(pool, "the castle and a museum").size).toBe(0);
    expect(matchRequestedPlaces(pool, "nothing specific").size).toBe(0);
    expect(matchRequestedPlaces(pool, "").size).toBe(0);
  });
});
