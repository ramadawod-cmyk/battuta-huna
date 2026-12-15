import { describe, expect, it } from "vitest";
import { DEFAULT_FREE_EDITS, canApplyEdit, editAllowance, freeEditsFrom, editLimitOn } from "./editAllowance";

describe("editAllowance", () => {
  it("counts down the free changes", () => {
    expect(editAllowance(3, 10, false)).toEqual({ freeEdits: 10, editsUsed: 3, editsLeft: 7, hasPass: false });
    expect(canApplyEdit(editAllowance(9, 10, false))).toBe(true);
  });

  it("stops at the allowance without a pass", () => {
    expect(editAllowance(12, 10, false).editsLeft).toBe(0);
    expect(canApplyEdit(editAllowance(10, 10, false))).toBe(false);
  });

  it("has no limit with a pass", () => {
    expect(editAllowance(40, 10, true).editsLeft).toBeNull();
    expect(canApplyEdit(editAllowance(40, 10, true))).toBe(true);
  });
});

describe("freeEditsFrom", () => {
  it("reads the configured number", () => {
    expect(freeEditsFrom("5")).toBe(5);
    expect(freeEditsFrom("0")).toBe(0);
  });

  it("falls back to the default", () => {
    for (const v of [undefined, "", "ten", "-1", "2.5", "5000"]) expect(freeEditsFrom(v)).toBe(DEFAULT_FREE_EDITS);
  });
});

describe("editLimitOn", () => {
  it("is off unless the setting says on", () => {
    expect(editLimitOn(undefined)).toBe(false);
    expect(editLimitOn("")).toBe(false);
    expect(editLimitOn("off")).toBe(false);
    expect(editLimitOn(" ON ")).toBe(true);
  });
});
