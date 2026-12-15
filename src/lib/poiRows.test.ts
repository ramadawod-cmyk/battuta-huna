import { describe, expect, it } from "vitest";
import { buildSiteRow, cleanGeneratedPois } from "./poiRows";
import { newPlacesOnly } from "./placeMatching";
import type { Site } from "./types";

const poi = (name: string, lat: number, lng: number) => ({
  name, nameAr: "x", category: "Nature", tags: [], description: "d", descriptionAr: "d", lat, lng, mustSee: false, durationMinutes: 60,
});

describe("cleaning a generated place list", () => {
  it("drops name repeats, known places and entries without coordinates, but keeps close neighbours", () => {
    const cached = [{ name: "Trabzon Castle", lat: 41.0054, lng: 39.723 }];
    const cleaned = cleanGeneratedPois(
      [poi("Uzungöl", 40.6218, 40.2797), poi("uzungöl", 40.7, 40.3), poi("Castle Gate", 41.0055, 39.7231), { name: "No pin" }, poi("Sümela Monastery", 40.6931, 39.6594)],
      cached,
    );
    expect(cleaned.map((p) => p.name)).toEqual(["Uzungöl", "Castle Gate", "Sümela Monastery"]);
  });

  it("with newPlacesOnly, doesn't keep a place twice under a different name", () => {
    const rows = cleanGeneratedPois([poi("Uzungöl", 40.6218, 40.2797), poi("Uzungöl Lake", 40.6181, 40.2953)]).map(
      (p) => buildSiteRow("trabzon", "Trabzon", p) as Site,
    );
    expect(newPlacesOnly(rows, []).map((s) => s.name)).toHaveLength(1);
  });
});
