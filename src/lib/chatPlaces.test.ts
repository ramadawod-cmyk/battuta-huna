import { describe, expect, it } from "vitest";
import { attachPlaces, extractPlaceNames, normalizePlaceName, splitPlaces } from "./chatPlaces";

const ID_A = "ChIJN1t_tDeuEmsRUsoyG83frY4";
const ID_B = "ChIJ3S-JXmauEmsRUcIaWtf4MzE";

describe("extractPlaceNames", () => {
  it("takes the PLACES line off the reply", () => {
    const out = extractPlaceNames("Try **Balat** and the **Spice Bazaar**.\n\nPLACES: Balat | Spice Bazaar");
    expect(out).toEqual({ text: "Try **Balat** and the **Spice Bazaar**.", names: ["Balat", "Spice Bazaar"] });
  });

  it("accepts a bold label, drops duplicates and keeps at most 3", () => {
    const out = extractPlaceNames("Hi\n**PLACES:** A | a | B | C | D");
    expect(out.names).toEqual(["A", "B", "C"]);
    expect(out.text).toBe("Hi");
  });

  it("leaves a reply without the line unchanged", () => {
    expect(extractPlaceNames("No places here.")).toEqual({ text: "No places here.", names: [] });
  });
});

describe("attachPlaces and splitPlaces", () => {
  it("round-trips a reply and its places", () => {
    const places = [
      { name: "Balat", placeId: ID_A },
      { name: "Spice Bazaar", placeId: ID_B },
    ];
    expect(splitPlaces(attachPlaces("Text", places))).toEqual({ text: "Text", places });
  });

  it("saves a reply without places as plain text", () => {
    expect(attachPlaces("Text", [])).toBe("Text");
    expect(splitPlaces("Text")).toEqual({ text: "Text", places: [] });
  });

  it("ignores malformed or unsafe places", () => {
    const content = `Text\n\n[[places]]${JSON.stringify([{ name: "Ok", placeId: ID_A }, { name: "Bad", placeId: "x\"><script>" }, { name: 5, placeId: ID_B }])}`;
    expect(splitPlaces(content).places).toEqual([{ name: "Ok", placeId: ID_A }]);
    expect(splitPlaces("Text\n\n[[places]]not json")).toEqual({ text: "Text\n\n[[places]]not json", places: [] });
  });
});

describe("normalizePlaceName", () => {
  it("ignores case, a leading 'the' and extra spaces", () => {
    expect(normalizePlaceName("The  Spice Bazaar")).toBe(normalizePlaceName("spice bazaar"));
  });
});
