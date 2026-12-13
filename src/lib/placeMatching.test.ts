import { describe, expect, it } from "vitest";
import { dedupePlaces, isSamePlace, matchRequestedPlaces, nameTokens, nearTheCity, newPlacesOnly } from "./placeMatching";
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

describe("nearTheCity", () => {
  const riyadh = (name: string, lat: number, lng: number, extra: Partial<Site> = {}) => place(name, lat, lng, { city_id: "riyadh", ...extra });
  // Real Riyadh output from staging (Dec 2026), including the two places from other cities.
  const generated = [
    riyadh("Al-Masmak Fortress", 24.6877, 46.7138),
    riyadh("Diriyah (At-Turaif District)", 24.7338, 46.5696),
    riyadh("Kingdom Centre Tower", 24.7116, 46.6745),
    riyadh("Murabba Palace", 24.6594, 46.7137),
    riyadh("Wadi Hanifah", 24.6174, 46.5706),
    riyadh("Asir National Park", 18.2164, 42.5053),
    riyadh("King Abdulaziz Center for World Culture (Ithra)", 26.3092, 50.1183),
    riyadh("Edge of the World (Jebel Fihrayn)", 24.9167, 45.9833, { kind: "activity", category: "Outdoor & Adventure" }),
    riyadh("Ushaiqer Heritage Village", 25.6833, 45.6833, { kind: "activity", category: "Day Trip" }),
  ];

  it("drops places from other cities and keeps nearby excursions and day trips", () => {
    const kept = nearTheCity(generated, []).map((s) => s.name);
    expect(kept).not.toContain("Asir National Park");
    expect(kept).not.toContain("King Abdulaziz Center for World Culture (Ithra)");
    expect(kept).toContain("Edge of the World (Jebel Fihrayn)");
    expect(kept).toContain("Ushaiqer Heritage Village");
    expect(kept).toHaveLength(7);
  });

  it("uses the cached places to place the city when the new batch is mostly wrong", () => {
    const cached = generated.slice(0, 5);
    expect(nearTheCity(generated.slice(5, 7), cached)).toEqual([]);
  });

  it("drops places with no usable coordinates", () => {
    expect(nearTheCity([riyadh("Nowhere", Number.NaN, 46.7)], generated.slice(0, 5))).toEqual([]);
  });
});

describe("newPlacesOnly", () => {
  it("keeps one copy of each new place and none already cached", () => {
    const cached = [place("Trabzon Castle", 41.0054, 39.723)];
    const incoming = [
      place("Uzungöl", 40.6218, 40.2797, { must_see: true }),
      place("Uzungöl Lake", 40.6181, 40.2953),
      place("Trabzon Castle (İçkale)", 41.0054, 39.7178),
    ];
    expect(newPlacesOnly(incoming, cached).map((s) => s.name)).toEqual(["Uzungöl"]);
  });
});
