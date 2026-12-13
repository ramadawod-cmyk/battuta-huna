import { describe, expect, it } from "vitest";
import { applyEditChanges, parse24h, parseClockTime, stableStringify } from "./tripEdits";
import type { Site, TripDay, TripSlot } from "./types";

const slot = (name: string, time: string, extra: Partial<TripSlot> = {}): TripSlot => ({
  time,
  name,
  description: "",
  category: "Landmark",
  tags: [],
  lat: 25.2,
  lng: 55.27,
  mapUrl: "",
  ...extra,
});

const days = (): TripDay[] => [
  { day: 1, label: "Old Dubai", slots: [slot("Dubai Creek", "9:00 AM"), slot("Spice Souk", "11:00 AM")] },
  {
    day: 2,
    label: "Towers",
    slots: [slot("Burj Khalifa", "9:00 AM", { nameAr: "برج خليفة" }), slot("DIFC Nightlife Strip", "8:30 PM"), slot("Gone", "1:00 PM", { _removed: true })],
  },
];

const park: Site = {
  id: "s1",
  city_id: "c1",
  name: "Burj Park",
  name_ar: "حديقة برج",
  category: "Park",
  tags: [],
  description: "Green space",
  lat: 25.19,
  lng: 55.27,
  google_place_id: "ChIJaW920IFCXz4RlvOpMJ8v1EI",
};

const names = (d: TripDay) => d.slots.filter((s) => !s._removed).map((s) => `${s.time} ${s.name}`);

describe("times", () => {
  it("reads 24-hour and displayed times", () => {
    expect(parse24h("16:05")).toBe(965);
    expect(parse24h("24:00")).toBeNull();
    expect(parseClockTime("12:30 AM")).toBe(30);
    expect(parseClockTime("12:00 PM")).toBe(720);
    expect(parseClockTime("8:30 PM")).toBe(1230);
  });
});

describe("applyEditChanges", () => {
  it("swaps the late-night stop for a saved park, keeping its time, without touching the original", () => {
    const original = days();
    const res = applyEditChanges(original, [{ action: "replace", day: 2, stop: "difc nightlife strip", place: "Burj Park" }], [park]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(names(res.days[1])).toEqual(["9:00 AM Burj Khalifa", "8:30 PM Burj Park"]);
    expect(res.days[1].slots.find((s) => s.name === "Burj Park")?.placeId).toBe(park.google_place_id);
    expect(res.preview).toEqual([{ action: "replace", day: 2, name: "DIFC Nightlife Strip", nameAr: null, newName: "Burj Park", newNameAr: "حديقة برج", time: "8:30 PM" }]);
    expect(names(original[1])).toContain("8:30 PM DIFC Nightlife Strip");
  });

  it("adds, retimes and moves, keeping each day in time order", () => {
    const res = applyEditChanges(
      days(),
      [
        { action: "add", day: 2, place: "حديقة برج", time: "16:00" },
        { action: "retime", day: 1, stop: "Spice Souk", time: "08:00", durationMinutes: 45 },
        { action: "move", day: 2, stop: "برج خليفة", toDay: 1, time: "10:00" },
      ],
      [park],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(names(res.days[0])).toEqual(["8:00 AM Spice Souk", "9:00 AM Dubai Creek", "10:00 AM Burj Khalifa"]);
    expect(res.days[0].slots[0].durationMinutes).toBe(45);
    expect(names(res.days[1])).toEqual(["4:00 PM Burj Park", "8:30 PM DIFC Nightlife Strip"]);
  });

  it("marks a removed stop the way the trip editor does", () => {
    const res = applyEditChanges(days(), [{ action: "remove", day: 1, stop: "Dubai Creek" }], []);
    expect(res.ok && res.days[0].slots[0]._removed).toBe(true);
  });

  it("explains what's wrong so Battuta can correct itself", () => {
    const err = (changes: unknown) => {
      const r = applyEditChanges(days(), changes, [park]);
      return r.ok ? "" : r.error;
    };
    expect(err([{ action: "remove", day: 9, stop: "x" }])).toContain("The days are 1, 2");
    expect(err([{ action: "remove", day: 2, stop: "Gone" }])).toContain('Its stops are: "Burj Khalifa", "DIFC Nightlife Strip"');
    expect(err([{ action: "add", day: 1, place: "Atlantis", time: "10:00" }])).toContain("not in SAVED PLACES");
    expect(err([{ action: "add", day: 1, place: "Burj Park", time: "4pm" }])).toContain("24-hour");
    expect(err([{ action: "move", day: 1, stop: "Spice Souk", toDay: 1 }])).toContain("already on day 1");
    expect(err([])).toBe("No changes given.");
    expect(err("nope")).toBe("No changes given.");
  });

  it("refuses to add a place already on the trip", () => {
    const res = applyEditChanges(days(), [{ action: "add", day: 1, place: "Burj Khalifa", time: "10:00" }], [{ ...park, name: "Burj Khalifa" }]);
    expect(res.ok ? "" : res.error).toContain("already on the trip");
  });
});

describe("stableStringify", () => {
  it("ignores key order", () => {
    expect(stableStringify({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(stableStringify({ a: [{ c: 3, d: 2 }], b: 1 }));
  });
});
