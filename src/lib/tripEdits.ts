import { formatClockTime, siteToSlot } from "./slots";
import { normalizePlaceName } from "./chatPlaces";
import { haversineMeters } from "./distance";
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
  /** retime only: the new length, when it changed. */
  durationMinutes?: number;
};

/**
 * A way a changed day no longer works: a stop running into the next one, too little time to get to
 * the next stop, or a day ending too late. In data form so the app can word it in either language.
 */
export type DayWarning =
  | { kind: "overlap"; day: number; name: string; nextName: string; endTime: string }
  | { kind: "travel"; day: number; name: string; nextName: string; travelMinutes: number; gapMinutes: number }
  | { kind: "late"; day: number; name: string; endTime: string };

export type EditResult =
  // newPlaces: places found with find_place that this edit adds, to save when it is applied.
  | { ok: true; days: TripDay[]; preview: EditPreviewItem[]; warnings: DayWarning[]; newPlaces: Site[] }
  | { ok: false; error: string };

// A day should end by 11 PM; a few minutes either way are not worth a warning.
const LATEST_END_MINUTES = 23 * 60;
const SLACK_MINUTES = 5;
const DEFAULT_STOP_MINUTES = 60;

/**
 * Rough travel time between two stops from their straight-line distance: walking up to about
 * 1.2 km, otherwise by road (40% longer than a straight line) at city speed for the first 14 km and
 * highway speed after that, plus time to get going. An estimate to catch "that's
 * across the city", not exact minutes (no traffic, no transport modes yet).
 */
export function estimateTravelMinutes(meters: number): number {
  const km = meters / 1000;
  if (km <= 1.2) return Math.round(((km * 1.3) / 4.5) * 60);
  const roadKm = km * 1.4;
  return Math.round((Math.min(roadKm, 14) / 25) * 60 + (Math.max(roadKm - 14, 0) / 60) * 60 + 10);
}

/** What doesn't work on a day as planned: overlapping stops, too little travel time, a late end. */
export function checkDayFit(day: TripDay): DayWarning[] {
  const stops = day.slots
    .filter((s) => !s._removed)
    .map((s) => ({ slot: s, start: parseClockTime(s.time) }))
    .filter((x): x is { slot: TripSlot; start: number } => x.start !== null);
  const warnings: DayWarning[] = [];
  stops.forEach(({ slot, start }, i) => {
    const end = start + (typeof slot.durationMinutes === "number" && slot.durationMinutes > 0 ? slot.durationMinutes : DEFAULT_STOP_MINUTES);
    const next = stops[i + 1];
    if (!next) {
      if (end > LATEST_END_MINUTES + SLACK_MINUTES) warnings.push({ kind: "late", day: day.day, name: slot.name, endTime: formatClockTime(end) });
      return;
    }
    const gap = next.start - end;
    if (gap < -SLACK_MINUTES) {
      warnings.push({ kind: "overlap", day: day.day, name: slot.name, nextName: next.slot.name, endTime: formatClockTime(end) });
      return;
    }
    const located = [slot.lat, slot.lng, next.slot.lat, next.slot.lng].every((n) => Number.isFinite(n) && n !== 0);
    if (!located) return;
    const travel = estimateTravelMinutes(haversineMeters(slot.lat, slot.lng, next.slot.lat, next.slot.lng));
    if (travel > Math.max(gap, 0) + SLACK_MINUTES) {
      warnings.push({ kind: "travel", day: day.day, name: slot.name, nextName: next.slot.name, travelMinutes: travel, gapMinutes: Math.max(gap, 0) });
    }
  });
  return warnings;
}

/** A warning as plain English, for Battuta. */
export function describeWarning(w: DayWarning): string {
  if (w.kind === "overlap") return `Day ${w.day}: "${w.name}" runs until ${w.endTime}, past the start of "${w.nextName}".`;
  if (w.kind === "travel") {
    return `Day ${w.day}: getting from "${w.name}" to "${w.nextName}" takes about ${w.travelMinutes} min, but there are only ${w.gapMinutes} min between them.`;
  }
  return `Day ${w.day}: the day now ends at ${w.endTime} ("${w.name}"), too late for most travellers.`;
}

const warningKey = (w: DayWarning) => `${w.kind}|${w.day}|${w.name}|${"nextName" in w ? w.nextName : ""}`;

/** The JSON schema of Battuta's propose_edit tool. */
export const PROPOSE_EDIT_TOOL = {
  name: "propose_edit",
  description:
    "Proposes a change to the itinerary. The traveller sees a preview with Apply and Cancel buttons; nothing changes until they tap Apply. Use it only when the traveller asks for a change or agrees to one you suggested. Put every change for this request in one call; a new call replaces the earlier proposal, so it must include all the changes. The result says whether the changed days still work (stops overlapping, too little time to travel between stops, a day ending too late).",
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
                "remove: take a stop off a day. move: move a stop to another day (toDay), optionally at a new time. retime: change a stop's start time (and optionally its duration). add: add a saved or found place to a day at a time. replace: swap a stop for a saved or found place, at the same time unless you give a new one (time).",
            },
            day: { type: "integer", description: "The day number the stop is on (for add: the day to add to)." },
            stop: { type: "string", description: "The stop's name exactly as in the itinerary (remove, move, retime, replace)." },
            place: { type: "string", description: "A place name exactly as in SAVED PLACES or as find_place returned it (add, replace)." },
            about: {
              type: "object",
              description: "Required when the place came from find_place (add, replace): what the traveller will see about it.",
              properties: {
                description: { type: "string", description: "One or two sentences in English: what it is and why it suits this traveller." },
                nameAr: { type: "string", description: "The place's name in Arabic." },
                descriptionAr: { type: "string", description: "The description in Arabic." },
                durationMinutes: { type: "integer", description: "How long a visit usually takes, in minutes." },
              },
              required: ["description", "nameAr", "descriptionAr", "durationMinutes"],
            },
            toDay: { type: "integer", description: "move only: the day to move the stop to." },
            time: { type: "string", description: "24-hour start time, HH:MM (add, retime; optional for move and replace)." },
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
export function applyEditChanges(days: TripDay[], changes: unknown, catalogue: Site[], found: Site[] = []): EditResult {
  if (!Array.isArray(changes) || changes.length === 0) return { ok: false, error: "No changes given." };
  if (changes.length > MAX_CHANGES) return { ok: false, error: `At most ${MAX_CHANGES} changes at once.` };

  const plan: TripDay[] = structuredClone(days);
  const touched = new Set<number>();
  const preview: EditPreviewItem[] = [];
  const findDay = (n: unknown) => plan.find((d) => d.day === n);
  const dayList = plan.map((d) => d.day).join(", ");
  const newPlaces: Site[] = [];
  const lookUp = (list: Site[], name: string) => list.find((p) => sameName(name, p.name) || sameName(name, p.name_ar));
  // A saved place, or a found one completed with what Battuta wrote about it. Saved places win, so
  // a place that is already in the catalogue is never saved twice.
  const findPlace = (name: unknown, about: unknown): Site | string | undefined => {
    if (typeof name !== "string") return undefined;
    const saved = lookUp(catalogue, name);
    if (saved) return saved;
    const hit = lookUp(found, name);
    if (!hit) return undefined;
    const a = (about && typeof about === "object" ? about : {}) as Record<string, unknown>;
    const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
    const description = str(a.description, 400);
    const minutes = Number(a.durationMinutes);
    if (description.length < 10 || !str(a.nameAr, 150) || !str(a.descriptionAr, 400)) {
      return `"${hit.name}" came from find_place, so give "about" with description, nameAr, descriptionAr and durationMinutes.`;
    }
    const place: Site = {
      ...hit,
      description,
      name_ar: str(a.nameAr, 150),
      description_ar: str(a.descriptionAr, 400),
      duration_minutes: Number.isInteger(minutes) && minutes >= 10 && minutes <= 600 ? minutes : null,
    };
    newPlaces.push(place);
    return place;
  };
  const onTrip = (name: string) => plan.some((d) => d.slots.some((s) => !s._removed && sameName(name, s.name)));

  for (const raw of changes) {
    const c = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const day = findDay(c.day);
    if (day) touched.add(day.day);
    if (!day) return { ok: false, error: `There is no day ${String(c.day)}. The days are ${dayList}.` };

    if (c.action === "add") {
      const place = findPlace(c.place, c.about);
      if (typeof place === "string") return { ok: false, error: place };
      if (!place) return { ok: false, error: `"${String(c.place)}" is not a saved place or a find_place result. Use find_place to look for it first.` };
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
      if (target) touched.add(target.day);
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
      preview.push({
        action: "retime",
        ...base,
        time: updated.time,
        ...(c.durationMinutes !== undefined ? { durationMinutes: updated.durationMinutes } : {}),
      });
    } else {
      const place = findPlace(c.place, c.about);
      if (typeof place === "string") return { ok: false, error: place };
      if (!place) return { ok: false, error: `"${String(c.place)}" is not a saved place or a find_place result. Use find_place to look for it first.` };
      if (onTrip(place.name)) return { ok: false, error: `"${place.name}" is already on the trip.` };
      let time = slot.time;
      if (c.time !== undefined) {
        const t = parse24h(c.time);
        if (t === null) return { ok: false, error: `The time "${String(c.time)}" is not a 24-hour HH:MM time.` };
        time = formatClockTime(t);
      }
      day.slots[index] = siteToSlot(place, time);
      day.slots = sortByTime(day.slots);
      preview.push({ action: "replace", ...base, newName: place.name, newNameAr: place.name_ar ?? null, time });
    }
  }
  // Only problems this change causes: a day that was already tight before isn't Battuta's to fix here.
  const warnings: DayWarning[] = [];
  for (const n of touched) {
    const before = new Set(checkDayFit(days.find((d) => d.day === n)!).map(warningKey));
    warnings.push(...checkDayFit(plan.find((d) => d.day === n)!).filter((w) => !before.has(warningKey(w))));
  }
  return { ok: true, days: plan, preview, warnings, newPlaces };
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
