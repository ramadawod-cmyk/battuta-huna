import { afterEach, describe, expect, it, vi } from "vitest";
import { browserCountry } from "./profile";

describe("browserCountry", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes the region from the browser language", () => {
    vi.stubGlobal("navigator", { language: "ar-SA" });
    expect(browserCountry()).toBe("SA");
  });

  it("is undefined when the language names no region", () => {
    vi.stubGlobal("navigator", { language: "ar" });
    expect(browserCountry()).toBeUndefined();
  });

  it("ignores script subtags that are not a country", () => {
    vi.stubGlobal("navigator", { language: "zh-Hant" });
    expect(browserCountry()).toBeUndefined();
  });
});
