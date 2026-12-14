import { isPlaceId } from "./googlePlacesApi";

/*
 * Google place cards under trip chat replies. Battuta ends a reply that recommends specific places
 * with a line "PLACES: name | name". The server takes that line off, finds each place's Google ID
 * (the trip's own stops first, then our saved places, then Google's free ID-only search) and saves
 * the reply with the found places after a marker. The chat splits them off again to show cards.
 * Shared by the trip-chat function and the browser, and unit-tested.
 */

export const MAX_CHAT_PLACES = 3;
const MAX_NAME_CHARS = 100;
const PLACES_LINE = /^\s*\**PLACES\**\s*:\s*(.*)$/i;
export const PLACES_MARKER = "\n\n[[places]]";

export type ChatPlace = { name: string; placeId: string };

/** Takes Battuta's "PLACES:" line off a reply: the reply without it, and up to 3 distinct names. */
export function extractPlaceNames(reply: string): { text: string; names: string[] } {
  const lines = reply.replace(/\r\n/g, "\n").split("\n");
  const names: string[] = [];
  const kept = lines.filter((line) => {
    const m = PLACES_LINE.exec(line);
    if (!m) return true;
    for (const raw of m[1].split("|")) {
      const name = raw.replace(/\*\*/g, "").trim();
      if (name && name.length <= MAX_NAME_CHARS && !names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
    }
    return false;
  });
  return { text: kept.join("\n").trim(), names: names.slice(0, MAX_CHAT_PLACES) };
}

/** The saved form of a reply: its text, then the places found for it, if any. */
export function attachPlaces(text: string, places: ChatPlace[]): string {
  return places.length ? `${text}${PLACES_MARKER}${JSON.stringify(places)}` : text;
}

/** A saved reply split back into its text and its places; anything malformed is ignored. */
export function splitPlaces(content: string): { text: string; places: ChatPlace[] } {
  const at = content.lastIndexOf(PLACES_MARKER);
  if (at < 0) return { text: content, places: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.slice(at + PLACES_MARKER.length));
  } catch {
    return { text: content, places: [] };
  }
  const places = Array.isArray(parsed)
    ? parsed
        .filter((p): p is ChatPlace => !!p && typeof p.name === "string" && isPlaceId(p.placeId))
        .slice(0, MAX_CHAT_PLACES)
        .map((p) => ({ name: p.name.slice(0, MAX_NAME_CHARS), placeId: p.placeId }))
    : [];
  return { text: content.slice(0, at), places };
}

/** A name in the form places are compared by: lower case, no "the", single spaces. */
export function normalizePlaceName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKC")
    .replace(/^the\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
}
