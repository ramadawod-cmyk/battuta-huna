import { describe, expect, it } from "vitest";
import en from "./en";
import ar from "./ar";
import reviewed from "../../../docs/copy/reviewed.json";
import { copyCsv, copyRows, copySummary, type ReviewedEntry } from "./copyReference";

const signOffs = reviewed as Record<string, ReviewedEntry>;

describe("copy reference", () => {
  const rows = copyRows(en, ar as Record<string, string>, signOffs);

  // Fails when copy changed without the reference being regenerated: run `npm run copy:update`.
  it("docs/copy is up to date with the dictionaries", async () => {
    await expect(copyCsv(rows)).toMatchFileSnapshot("../../../docs/copy/copy-reference.csv");
    await expect(copySummary(rows)).toMatchFileSnapshot("../../../docs/copy/copy-summary.md");
  });

  it("only signs off keys that exist", () => {
    expect(Object.keys(signOffs).filter((key) => !(key in en))).toEqual([]);
  });

  it("marks edited text as changed since review", () => {
    const [row] = copyRows({ "a.b": "New" }, { "a.b": "جديد" }, { "a.b": { en: "Old", ar: "جديد", reviewed: "2026-12-20" } });
    expect(row.status).toBe("Changed since review");
  });
});
