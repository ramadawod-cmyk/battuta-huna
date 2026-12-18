import { describe, expect, it } from "vitest";
import { isInviteCode, normalizeEmail, visitSource } from "./beta";

describe("normalizeEmail", () => {
  it("accepts and lower-cases a plain address", () => {
    expect(normalizeEmail("  Sara.K@Example.COM ")).toBe("sara.k@example.com");
  });
  it("refuses what isn't an address", () => {
    expect(normalizeEmail("sara")).toBeNull();
    expect(normalizeEmail("sara@example")).toBeNull();
    expect(normalizeEmail("sa ra@example.com")).toBeNull();
    expect(normalizeEmail(42)).toBeNull();
  });
});

describe("visitSource", () => {
  it("reads the link's own source and video first", () => {
    expect(visitSource("?src=TikTok&v=petra-day1", "https://www.instagram.com/")).toEqual({ source: "tiktok", campaign: "petra-day1" });
    expect(visitSource("?utm_source=youtube&utm_campaign=alula", "")).toEqual({ source: "youtube", campaign: "alula" });
  });
  it("falls back to the referring site", () => {
    expect(visitSource("", "https://l.instagram.com/?u=x")).toEqual({ source: "instagram", campaign: null });
    expect(visitSource("", "https://m.youtube.com/watch?v=1")).toEqual({ source: "youtube", campaign: null });
    expect(visitSource("", "")).toEqual({ source: null, campaign: null });
  });
});

describe("isInviteCode", () => {
  it("accepts only url-safe codes of a sensible length", () => {
    expect(isInviteCode("wave1-Kx82pq")).toBe(true);
    expect(isInviteCode("abc")).toBe(false);
    expect(isInviteCode("bad code!")).toBe(false);
  });
});
