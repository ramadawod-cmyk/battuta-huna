import { describe, expect, it } from "vitest";
import { parseChatText, parseInline } from "./chatFormat";

describe("parseInline", () => {
  it("splits out bold runs", () => {
    expect(parseInline("Try **Cacio e Pepe** today")).toEqual([
      { text: "Try ", bold: false },
      { text: "Cacio e Pepe", bold: true },
      { text: " today", bold: false },
    ]);
  });

  it("leaves an unmatched ** as text", () => {
    expect(parseInline("5 ** 2")).toEqual([{ text: "5 ** 2", bold: false }]);
  });
});

describe("parseChatText", () => {
  it("turns a reply like the Rome food answer into a title, a list and paragraphs", () => {
    const blocks = parseChatText(
      "Rome rewards food lovers:\n\n**Classic pasta**\n- **Cacio e Pepe**: cheese and pepper\n- **Carbonara**: contains pork\n\n**Tip:** halal places exist near the Vatican.",
    );
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "paragraph", "bullets", "paragraph"]);
    expect(blocks[1]).toEqual({ kind: "paragraph", lines: [[{ text: "Classic pasta", bold: true }]] });
    expect(blocks[2]).toMatchObject({ kind: "bullets", items: [[{ text: "Cacio e Pepe", bold: true }, { text: ": cheese and pepper", bold: false }], expect.anything()] });
  });

  it("keeps consecutive lines in one paragraph and numbered lists apart from bullets", () => {
    const blocks = parseChatText("Line one\nline two\n1. first\n2. second\n- a bullet");
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "numbers", "bullets"]);
    expect(blocks[0]).toMatchObject({ lines: [[{ text: "Line one" }], [{ text: "line two" }]] });
  });

  it("shows a heading as a bold line, never as markup", () => {
    expect(parseChatText("## Day 2\nBusy but fine")).toEqual([
      { kind: "paragraph", lines: [[{ text: "Day 2", bold: true }], [{ text: "Busy but fine", bold: false }]] },
    ]);
  });

  it("treats HTML as plain text", () => {
    expect(parseChatText("<b>hi</b>")).toEqual([{ kind: "paragraph", lines: [[{ text: "<b>hi</b>", bold: false }]] }]);
  });
});
