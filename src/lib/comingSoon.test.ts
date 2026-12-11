import { describe, expect, it } from "vitest";
import { isComingSoonHost } from "./comingSoon";

describe("isComingSoonHost", () => {
  it("shows the holding page on the production domains", () => {
    expect(isComingSoonHost("battutahuna.com")).toBe(true);
    expect(isComingSoonHost("www.battutahuna.com")).toBe(true);
    expect(isComingSoonHost("WWW.BattutaHuna.com")).toBe(true);
    expect(isComingSoonHost("main--battutahuna.netlify.app")).toBe(true);
  });

  it("keeps the full app on staging, previews and local dev", () => {
    expect(isComingSoonHost("staging.battutahuna.com")).toBe(false);
    expect(isComingSoonHost("deploy-preview-20--battutahuna.netlify.app")).toBe(false);
    expect(isComingSoonHost("localhost")).toBe(false);
    expect(isComingSoonHost("127.0.0.1")).toBe(false);
  });
});
