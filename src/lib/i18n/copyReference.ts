// Builds docs/copy/copy-reference.csv and docs/copy/copy-summary.md from the dictionaries and the
// reviewer's sign-offs (docs/copy/reviewed.json). copyReference.test.ts keeps both files current:
// after changing any copy, run `npm run copy:update` and commit the result. See docs/copy/README.md.

export type Dictionary = Record<string, string>;
export type ReviewedEntry = { en: string; ar: string; reviewed: string };
export type Status = "Reviewed" | "Changed since review" | "Not reviewed";

export type CopyRow = { key: string; area: string; en: string; ar: string; status: Status; reviewed: string };

export function copyRows(en: Dictionary, ar: Dictionary, reviewed: Record<string, ReviewedEntry>): CopyRow[] {
  return Object.keys(en)
    .sort()
    .map((key) => {
      const signedOff = reviewed[key];
      const status: Status = !signedOff
        ? "Not reviewed"
        : signedOff.en === en[key] && signedOff.ar === ar[key]
          ? "Reviewed"
          : "Changed since review";
      return { key, area: key.split(".")[0], en: en[key], ar: ar[key] ?? "", status, reviewed: signedOff?.reviewed ?? "" };
    });
}

const csvCell = (value: string) => `"${value.replace(/"/g, '""')}"`;

/** UTF-8 with a byte-order mark so Excel shows the Arabic correctly when the file is opened. */
export function copyCsv(rows: CopyRow[]): string {
  const header = ["Key", "Area", "English", "Arabic", "Status", "Reviewed on"];
  const lines = [header, ...rows.map((r) => [r.key, r.area, r.en, r.ar, r.status, r.reviewed])];
  return "\uFEFF" + lines.map((cells) => cells.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function copySummary(rows: CopyRow[]): string {
  const count = (list: CopyRow[], status: Status) => list.filter((r) => r.status === status).length;
  const areas = [...new Set(rows.map((r) => r.area))].sort();
  const changed = rows.filter((r) => r.status === "Changed since review");
  return [
    "# Copy review status",
    "",
    "Generated from `src/lib/i18n/en.ts`, `ar.ts` and `docs/copy/reviewed.json` by `npm run copy:update`. Do not edit by hand.",
    "",
    `**${rows.length} keys:** ${count(rows, "Reviewed")} reviewed, ${count(rows, "Changed since review")} changed since review, ${count(rows, "Not reviewed")} not reviewed.`,
    "",
    "| Area | Keys | Reviewed | Changed since review | Not reviewed |",
    "|---|---|---|---|---|",
    ...areas.map((area) => {
      const list = rows.filter((r) => r.area === area);
      return `| ${area} | ${list.length} | ${count(list, "Reviewed")} | ${count(list, "Changed since review")} | ${count(list, "Not reviewed")} |`;
    }),
    "",
    "## Changed since review",
    "",
    changed.length === 0 ? "None." : changed.map((r) => `- \`${r.key}\``).join("\n"),
    "",
  ].join("\n");
}
