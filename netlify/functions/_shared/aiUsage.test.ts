import { describe, expect, it } from "vitest";
import { deviceIdFrom } from "./aiUsage";

const event = (id: string) => ({ httpMethod: "POST", headers: { "x-device-id": id }, body: null });

describe("deviceIdFrom", () => {
  it("accepts current UUID device ids", () => {
    expect(deviceIdFrom(event("dev-d81561cd-96ec-4da9-a0ec-ee270eb9929b"))).toBe("dev-d81561cd-96ec-4da9-a0ec-ee270eb9929b");
  });

  it("accepts the older base-36 device ids", () => {
    expect(deviceIdFrom(event("dev-k3j9x2m1qzlmtz4abc"))).toBe("dev-k3j9x2m1qzlmtz4abc");
  });

  it("rejects anything else", () => {
    for (const bad of ["", "anonymous", "dev-", "dev-short", "abc-k3j9x2m1qzlmtz4abc", "dev-has spaces here", "dev-" + "a".repeat(80)]) {
      expect(deviceIdFrom(event(bad))).toBeNull();
    }
  });
});
