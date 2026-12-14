import { Camera, Moon, Utensils, Waves } from "lucide-react";
import { describe, expect, it } from "vitest";
import { categoryPicture } from "./categoryPicture";

describe("categoryPicture", () => {
  it("uses the category's own icon and colour", () => {
    expect(categoryPicture("Food & Market")).toEqual({ icon: Utensils, accent: "purple" });
    expect(categoryPicture("Beach & Swim")).toEqual({ icon: Waves, accent: "teal" });
  });

  it("maps loose categories onto ours, by kind", () => {
    expect(categoryPicture("bar crawl", "activity").icon).toBe(Moon);
    expect(categoryPicture("street food market").icon).toBe(Utensils);
  });

  it("falls back to sightseeing", () => {
    expect(categoryPicture(null).icon).toBe(Camera);
    expect(categoryPicture("something else").icon).toBe(Camera);
  });
});
