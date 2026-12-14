import { describe, expect, it } from "vitest";
import { totalFromContentRange } from "./chatCounts";

describe("totalFromContentRange", () => {
  it("reads the total", () => {
    expect(totalFromContentRange("0-24/57")).toBe(57);
    expect(totalFromContentRange("*/0")).toBe(0);
  });

  it("is null without a total", () => {
    expect(totalFromContentRange(null)).toBeNull();
    expect(totalFromContentRange("0-24/*")).toBeNull();
  });
});
