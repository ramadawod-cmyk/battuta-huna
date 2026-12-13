import { describe, expect, it } from "vitest";
import { applyLookups, googleMapsUrl } from "./googlePlaces";
import { isPlaceId, parseTextSearch, textSearchBody, toPlaceMatch } from "./googlePlacesApi";

describe("Google Places request and response", () => {
  it("asks for the place by name, city and country, steered by the AI's coordinates", () => {
    const body = textSearchBody({ name: "Masmak Fortress", lat: 24.6877, lng: 46.7219 }, "Riyadh", "Saudi Arabia");
    expect(body.textQuery).toBe("Masmak Fortress, Riyadh, Saudi Arabia");
    expect(body.maxResultCount).toBe(1);
    expect(body.locationBias).toEqual({ circle: { center: { latitude: 24.6877, longitude: 46.7219 }, radius: 50000 } });
  });

  it("leaves out the location bias when there are no coordinates", () => {
    expect(textSearchBody({ name: "Masmak Fortress", lat: null, lng: null }, "Riyadh", "").locationBias).toBeUndefined();
  });

  it("reads the first place's ID, location and closed status", () => {
    const response = {
      places: [{ id: "ChIJmasmak0000", location: { latitude: 24.6312, longitude: 46.7134 }, businessStatus: "OPERATIONAL" }],
    };
    expect(parseTextSearch(response)).toEqual({ placeId: "ChIJmasmak0000", lat: 24.6312, lng: 46.7134, closed: false });
    expect(toPlaceMatch({ id: "ChIJgone000000", location: { latitude: 1, longitude: 2 }, businessStatus: "CLOSED_PERMANENTLY" })?.closed).toBe(true);
  });

  it("treats an empty or malformed response as not found", () => {
    expect(parseTextSearch({})).toBeNull();
    expect(parseTextSearch({ places: [] })).toBeNull();
    expect(parseTextSearch({ places: [{ id: "ChIJnoloc00000" }] })).toBeNull();
  });

  it("accepts only URL-safe place IDs", () => {
    expect(isPlaceId("ChIJC8HakaIRkFQRiOgkgdHmqkk")).toBe(true);
    expect(isPlaceId("../../admin")).toBe(false);
    expect(isPlaceId("")).toBe(false);
  });
});

describe("applyLookups", () => {
  const now = new Date("2026-12-14T00:00:00Z");
  const row = (name: string) => ({ name, lat: 24.6877, lng: 46.7219, map_url: null as string | null });

  it("moves found places to Google's coordinates and records the place ID and date", () => {
    const [masmak] = applyLookups([row("Masmak Fortress")], [[{ placeId: "ChIJmasmak0000", lat: 24.6312, lng: 46.7134, closed: false }]], new Set(), now);
    expect(masmak).toMatchObject({ lat: 24.6312, lng: 46.7134, google_place_id: "ChIJmasmak0000", google_location_at: now.toISOString() });
    expect(masmak.map_url).toBe(googleMapsUrl("Masmak Fortress", "ChIJmasmak0000"));
  });

  it("drops places Google doesn't know and places closed for good", () => {
    const kept = applyLookups(
      [row("Invented Souq"), row("Closed Museum"), row("Masmak Fortress")],
      [[null, { placeId: "ChIJclosed0000", lat: 1, lng: 2, closed: true }, { placeId: "ChIJmasmak0000", lat: 24.63, lng: 46.71, closed: false }]],
      new Set(),
      now,
    );
    expect(kept.map((r) => r.name)).toEqual(["Masmak Fortress"]);
  });

  it("keeps the AI's version when the lookup failed or wasn't available", () => {
    const failedOne = applyLookups([row("A"), row("B")], [[{ error: true }, null]], new Set(), now);
    expect(failedOne).toEqual([{ ...row("A"), google_place_id: null, google_location_at: null }]);
    const unavailable = applyLookups([row("A"), row("B")], [null], new Set(), now);
    expect(unavailable.map((r) => r.lat)).toEqual([24.6877, 24.6877]);
  });

  it("keeps one copy of the same Google place, and none of a place the city already has", () => {
    const masmak = { placeId: "ChIJmasmak0000", lat: 24.63, lng: 46.71, closed: false };
    const museum = { placeId: "ChIJmuseum0000", lat: 24.65, lng: 46.71, closed: false };
    const kept = applyLookups([row("Masmak Fortress"), row("Al Masmak Palace"), row("National Museum")], [[masmak, masmak, museum]], new Set(["ChIJmuseum0000"]), now);
    expect(kept.map((r) => r.name)).toEqual(["Masmak Fortress"]);
  });

  it("reads results across batches of 25", () => {
    const rows = Array.from({ length: 27 }, (_, i) => row(`Place ${i}`));
    const first = rows.slice(0, 25).map((_, i) => ({ placeId: `ChIJfirst${String(i).padStart(5, "0")}`, lat: 24, lng: 46, closed: false }));
    const kept = applyLookups(rows, [first, [null, { placeId: "ChIJlast000000", lat: 25, lng: 47, closed: false }]], new Set(), now);
    expect(kept).toHaveLength(26);
    expect(kept[25]).toMatchObject({ name: "Place 26", google_place_id: "ChIJlast000000", lat: 25 });
  });
});
