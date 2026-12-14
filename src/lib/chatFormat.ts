/*
 * The small set of formatting the trip chat displays: paragraphs, bullet lists, numbered lists and
 * **bold**. Parsed into plain data and rendered as React elements (see ChatText), never as HTML, so
 * nothing in a reply can inject markup. Anything else (headings, tables, links) shows as text.
 */

export type Inline = { text: string; bold: boolean };
export type Block =
  | { kind: "paragraph"; lines: Inline[][] }
  | { kind: "bullets"; items: Inline[][] }
  | { kind: "numbers"; items: Inline[][] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBER = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;

/** Splits "**bold**" runs out of a line; an unmatched "**" stays as text. */
export function parseInline(line: string): Inline[] {
  const parts: Inline[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m.index > last) parts.push({ text: line.slice(last, m.index), bold: false });
    parts.push({ text: m[1], bold: true });
    last = m.index + m[0].length;
  }
  if (last < line.length) parts.push({ text: line.slice(last), bold: false });
  return parts.filter((p) => p.text.length > 0);
}

export function parseChatText(text: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const last = blocks[blocks.length - 1];
    if (!line.trim()) {
      // A blank line ends the current block.
      if (last) blocks.push({ kind: "paragraph", lines: [] });
      continue;
    }
    const bullet = BULLET.exec(line);
    const number = bullet ? null : NUMBER.exec(line);
    if (bullet || number) {
      const kind = bullet ? "bullets" : "numbers";
      const item = parseInline((bullet || number)![1]);
      if (last && last.kind === kind) last.items.push(item);
      else blocks.push({ kind, items: [item] });
      continue;
    }
    const heading = HEADING.exec(line);
    // A heading becomes a bold line of its own.
    const inline = heading ? [{ text: heading[1].replace(/\*\*/g, ""), bold: true }] : parseInline(line);
    if (last && last.kind === "paragraph" && last.lines.length > 0 && !heading) last.lines.push(inline);
    else if (last && last.kind === "paragraph" && last.lines.length === 0) last.lines.push(inline);
    else blocks.push({ kind: "paragraph", lines: [inline] });
  }
  return blocks.filter((b) => (b.kind === "paragraph" ? b.lines.length > 0 : b.items.length > 0));
}
