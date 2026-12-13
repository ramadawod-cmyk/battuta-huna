import { formatClockTime, siteToSlot } from "./slots";
import { normalizePlaceName } from "./chatPlaces";
import type { Site, TripDay, TripSlot } from "./types";

/*
 * Changes to a trip proposed in the trip chat. Battuta proposes a list of changes; they are checked
 * against the trip and the city's saved places and turned into the new plan here, but nothing is
 * saved until the traveller taps Apply (netlify/functions/trip-chat.ts). Pure, shared by the
 * function and tests.
 *
 * Only saved places (the SAVED PLACES list in the prompt) can be added: a place we don't have yet
 * goes through the generation pipeline first (a later step).
 */

export const MAX_CHANGES = 10;

export type EditChange =
  | { action: "remove"; day: number; stop: string }
  | { action: "move"; day: number; stop: string; toDay: number; time?: string }
  | { action: "retime"; day: number; stop: string; time: string; durationMinutes?: number }
  | { action: "add"; day: number; place: string; time: string }
  | { action: "replace"; day: number; stop: string; place: string };

/** One line of the preview the traveller sees, in data form so the app can word it in either language. */
export type EditPreviewItem = {
  action: EditChange["action"];
  day: number;
  name: string;
  nameAr?: string | null;
  toDay?: number;
  time?: string;
  newName?: string;
  newNameAr?: string | null;
};

export type EditResult =
  | { ok: true; days: TripDay[]; preview: EditPreviewItem[] }
  | { ok: false; error: string };

/** The JSON schema of Battuta's propose_edit tool. */
export const PROPOSE_EDIT_TOOL = {
  name: "propose_edit",
  description:
    "Proposes a change to the itinerary. The traveller sees a preview with Apply and Cancel buttons; nothing changes until they tap Apply. Use it only when the traveller asks for a change or agrees to one you suggested. Put every change for this request in one call.",
  input_schema: {
    type: "object" as const,
    properties: {
      summary: {
        type: "string",
        description: "One short sentence describing the change, in the traveller's language.",
      },
      changes: {
        type: "array",
        minItems: 1,
        maxItems: MAX_CHANGES,
        items: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["remove", "move", "retime", "add", "replace"],
              description:
                "remove: take a stop off a day. move: move a stop to another day (toDay), optionally at a new time. retime: change a stop's start time (and optionally its duration). add: add a saved place to a day at a time. replace: swap a stop for a saved place at the same time.",
            },
            day: { type: "integer", description: "The day number the stop is on (for add: the day to add to)." },
            stop: { type: "string", description: "The stop's name exactly as in the itinerary (remove, move, retime, replace)." },
            place: { type: "string", description: "A place name exactly as in SAVED PLACES (add, replace)." },
            toDay: { type: "integer", description: "move only: the day to move the stop to." },
            time: { type: "string", description: "24-hour start time, HH:MM (add, retime; optional for move)." },
            durationMinutes: { type: "integer", description: "retime only, optional: the new duration in minutes." },
          },
          required: ["action", "day"],
        },
      },
    },
    required: ["summary", "changes"],
  },
};

/** "14:30" -> minutes after midnight, or null. */
export function parse24h(time: unknown): number | null {
  if (typeof time !== "string") return null;
  const m = /^\s*([01]?\d|2[0-3]):([0-5]\d)\s*$/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** A stop's displayed time ("2:30 PM") -> minutes after midnight, or null. */
export function parseClockTime(time: unknown): number | null {
  if (typeof time !== "string") return null;
  const m = /^\s*(\d{1,2}):(\d{2})\s*([AaPp][Mm])?\s*$/.exec(time);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  if (minute > 59 || hour > 23) return null;
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0);
  }
  return hour * 60 + minute;
}

/** Orders a day's stops by start time; stops without a readable time keep their place at the end. */
function sortByTime(slots: TripSlot[]): TripSlot[] {
  return slots
    .map((slot, i) => ({ slot, i, t: parseClockTime(slot.time) }))
    .sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity) || a.i - b.i)
    .map((x) => x.slot);
}

function sameName(a: string, b: string | null | undefined): boolean {
  return !!b && normalizePlaceName(a) === normalizePlaceName(b);
}

function stopNames(day: TripDay): string {
  return day.slots.filter((s) => !s._removed).map((s) => `"${s.name}"`).join(", ") || "none";
}

/**
 * Applies the proposed changes to a copy of the plan. Any change that doesn't fit the trip (an
 * unknown day, stop or place, a bad time) fails the whole proposal with a message Battuta can act on.
 */
export function applyEditChanges(days: TripDay[], changes: unknown, catalogue: Site[]): EditResult {
  if (!Array.isArray(changes) || changes.length === 0) return { ok: false, error: "No changes given." };
  if (changes.length > MAX_CHANGES) return { ok: false, error: `At most ${MAX_CHANGES} changes at once.` };

  const plan: TripDay[] = structuredClone(days);
  const preview: EditPreviewItem[] = [];
  const findDay = (n: unknown) => plan.find((d) => d.day === n);
  const dayList = plan.map((d) => d.day).join(", ");
  const findPlace = (name: unknown) =>
    typeof name === "string" ? catalogue.find((p) => sameName(name, p.name) || sameName(name, p.name_ar)) : undefined;
  const onTrip = (name: string) => plan.some((d) => d.slots.some((s) => !s._removed && sameName(name, s.name)));

  for (const raw of changes) {
    const c = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const day = findDay(c.day);
    if (!day) return { ok: false, error: `There is no day ${String(c.day)}. The days are ${dayList}.` };

    if (c.action === "add") {
      const place = findPlace(c.place);
      if (!place) return { ok: false, error: `"${String(c.place)}" is not in SAVED PLACES, so it can't be added. Only saved places can be added for now.` };
      if (onTrip(place.name)) return { ok: false, error: `"${place.name}" is already on the trip.` };
      const t = parse24h(c.time);
      if (t === null) return { ok: false, error: `The time "${String(c.time)}" is not a 24-hour HH:MM time.` };
      day.slots = sortByTime([...day.slots, siteToSlot(place, formatClockTime(t))]);
      preview.push({ action: "add", day: day.day, name: place.name, nameAr: place.name_ar ?? null, time: formatClockTime(t) });
      continue;
    }

    if (!["remove", "move", "retime", "replace"].includes(String(c.action))) {
      return { ok: false, error: `Unknown action "${String(c.action)}".` };
    }
    const index = day.slots.findIndex((s) => !s._removed && typeof c.stop === "string" && (sameName(c.stop, s.name) || sameName(c.stop, s.nameAr)));
    if (index < 0) return { ok: false, error: `Day ${day.day} has no stop called "${String(c.stop)}". Its stops are: ${stopNames(day)}.` };
    const slot = day.slots[index];
    const base = { day: day.day, name: slot.name, nameAr: slot.nameAr ?? null };

    if (c.action === "remove") {
      day.slots[index] = { ...slot, _removed: true };
      preview.push({ action: "remove", ...base });
    } else if (c.action === "move") {
      const target = findDay(c.toDay);
      if (!target) return { ok: false, error: `There is no day ${String(c.toDay)}. The days are ${dayList}.` };
      if (target === day) return { ok: false, error: `"${slot.name}" is already on day ${day.day}; use retime to change its time.` };
      let time = slot.time;
      if (c.time !== undefined) {
        const t = parse24h(c.time);
        if (t === null) return { ok: false, error: `The time "${String(c.time)}" is not a 24-hour HH:MM time.` };
        time = formatClockTime(t);
      }
      day.slots.splice(index, 1);
      target.slots = sortByTime([...target.slots, { ...slot, time }]);
      preview.push({ action: "move", ...base, toDay: target.day, time });
    } else if (c.action === "retime") {
      const t = parse24h(c.time);
      if (t === null) return { ok: false, error: `The time "${String(c.time)}" is not a 24-hour HH:MM time.` };
      const updated: TripSlot = { ...slot, time: formatClockTime(t) };
      if (c.durationMinutes !== undefined) {
        const d = Number(c.durationMinutes);
        if (!Number.isInteger(d) || d < 10 || d > 600) return { ok: false, error: "durationMinutes must be a whole number from 10 to 600." };
        updated.durationMinutes = d;
      }
      day.slots[index] = updated;
      day.slots = sortByTime(day.slots);
      preview.push({ action: "retime", ...base, time: updated.time });
    } else {
      const place = findPlace(c.place);
      if (!place) return { ok: false, error: `"${String(c.place)}" is not in SAVED PLACES, so it can't be swapped in. Only saved places can be added for now.` };
      if (onTrip(place.name)) return { ok: false, error: `"${place.name}" is already on the trip.` };
      day.slots[index] = siteToSlot(place, slot.time);
      preview.push({ action: "replace", ...base, newName: place.name, newNameAr: place.name_ar ?? null, time: slot.time });
    }
  }
  return { ok: true, days: plan, preview };
}

/** JSON with object keys sorted, so the same plan always gives the same text (and hash). */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}
