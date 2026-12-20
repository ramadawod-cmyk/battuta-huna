import { describe, expect, it } from "vitest";
import { visitorCountry } from "./geo";

const geoHeader = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");

describe("visitorCountry", () => {
  it("reads the country from Netlify's geo header", () => {
    expect(visitorCountry({ "x-nf-geo": geoHeader({ city: "Dubai", country: { code: "AE", name: "UAE" } }) })).toBe("AE");
  });

  it("falls back to x-country", () => {
    expect(visitorCountry({ "x-country": "sa" })).toBe("SA");
  });

  it("ignores a broken geo header and uses x-country", () => {
    expect(visitorCountry({ "x-nf-geo": "not-base64-json", "x-country": "KW" })).toBe("KW");
  });

  it("is undefined with no location headers or a bad code", () => {
    expect(visitorCountry({})).toBeUndefined();
    expect(visitorCountry(undefined)).toBeUndefined();
    expect(visitorCountry({ "x-country": "Dubai" })).toBeUndefined();
  });
});
