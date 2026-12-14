import { describe, expect, it } from "vitest";
import { applyEditChanges, checkDayFit, describeWarning, estimateTravelMinutes, parse24h, parseClockTime, stableStringify } from "./tripEdits";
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
    expect(res.preview[1]).toMatchObject({ action: "retime", durationMinutes: 45 });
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
    expect(err([{ action: "add", day: 1, place: "Atlantis", time: "10:00" }])).toContain("Use find_place");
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

describe("day fit", () => {
  // Day 1: two stops 1 km apart, an hour each, with a 30-minute gap.
  const tight = (): TripDay[] => [
    {
      day: 1,
      label: "",
      slots: [
        slot("Museum", "9:00 AM", { durationMinutes: 60, lat: 25.2, lng: 55.27 }),
        slot("Souk", "10:30 AM", { durationMinutes: 60, lat: 25.209, lng: 55.27 }),
      ],
    },
  ];
  const desert: Site = { ...park, name: "Desert Safari", name_ar: null, duration_minutes: 240, lat: 24.9, lng: 55.6 };

  it("estimates walking for short hops and road travel for longer ones", () => {
    expect(estimateTravelMinutes(1000)).toBe(17);
    expect(estimateTravelMinutes(10_000)).toBe(44);
  });

  it("flags a swapped-in place that takes longer and is far away", () => {
    const res = applyEditChanges(tight(), [{ action: "replace", day: 1, stop: "Museum", place: "Desert Safari" }], [desert]);
    expect(res.ok && res.warnings.map((w) => w.kind)).toEqual(["overlap"]);
    if (!res.ok) return;
    expect(describeWarning(res.warnings[0])).toBe('Day 1: "Desert Safari" runs until 1:00 PM, past the start of "Souk".');
  });

  it("flags too little time to travel, and a day ending too late", () => {
    const far = applyEditChanges(tight(), [{ action: "add", day: 1, place: "Desert Safari", time: "11:35" }], [{ ...desert, duration_minutes: 60 }]);
    expect(far.ok && far.warnings).toEqual([{ kind: "travel", day: 1, name: "Souk", nextName: "Desert Safari", travelMinutes: 97, gapMinutes: 5 }]);
    const late = applyEditChanges(tight(), [{ action: "retime", day: 1, stop: "Souk", time: "22:30" }], []);
    expect(late.ok && late.warnings).toEqual([{ kind: "late", day: 1, name: "Souk", endTime: "11:30 PM" }]);
  });

  it("doesn't blame a change for problems the day already had", () => {
    const days = tight();
    days[0].slots[1].time = "9:30 AM"; // already overlapping
    const res = applyEditChanges(days, [{ action: "retime", day: 1, stop: "Souk", time: "09:45" }], []);
    expect(res.ok && res.warnings).toEqual([]);
    expect(checkDayFit(days[0]).map((w) => w.kind)).toEqual(["overlap"]);
  });

  it("reports nothing when the day still works", () => {
    const res = applyEditChanges(tight(), [{ action: "retime", day: 1, stop: "Souk", time: "11:00" }], []);
    expect(res.ok && res.warnings).toEqual([]);
  });
});

describe("stableStringify", () => {
  it("ignores key order", () => {
    expect(stableStringify({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(stableStringify({ a: [{ c: 3, d: 2 }], b: 1 }));
  });
});

describe("found places", () => {
  const found: Site = {
    id: "dubai-al-fanar",
    city_id: "dubai",
    name: "Al Fanar Restaurant",
    category: "Food & Market",
    tags: [],
    description: "",
    lat: 25.2,
    lng: 55.27,
    google_place_id: "ChIJ-found-place-id",
  };
  const about = { description: "Emirati home cooking in a café styled as old Dubai.", nameAr: "مطعم الفنار", descriptionAr: "مطبخ إماراتي تقليدي.", durationMinutes: 75 };

  it("adds a found place with what Battuta wrote about it, and returns it to save", () => {
    const r = applyEditChanges(days(), [{ action: "add", day: 1, place: "Al Fanar Restaurant", time: "19:30", about }], [], [found]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const slot = r.days[0].slots.find((s) => s.name === "Al Fanar Restaurant")!;
    expect(slot).toMatchObject({ nameAr: "مطعم الفنار", durationMinutes: 75, placeId: "ChIJ-found-place-id" });
    expect(r.newPlaces).toHaveLength(1);
    expect(r.newPlaces[0]).toMatchObject({ id: "dubai-al-fanar", description: about.description });
  });

  it("asks for the details when they are missing", () => {
    const r = applyEditChanges(days(), [{ action: "add", day: 1, place: "Al Fanar Restaurant", time: "19:30" }], [], [found]);
    expect(r.ok ? "" : r.error).toContain('give "about"');
  });

  it("prefers the saved place of the same name, which is not saved again", () => {
    const saved = { ...found, description: "Saved already." };
    const r = applyEditChanges(days(), [{ action: "add", day: 1, place: "Al Fanar Restaurant", time: "19:30" }], [saved], [found]);
    expect(r.ok && r.newPlaces).toEqual([]);
  });
});

describe("replace with a new time", () => {
  it("moves the new place to the given time", () => {
    const r = applyEditChanges(days(), [{ action: "replace", day: 1, stop: "Spice Souk", place: "Burj Park", time: "19:30" }], [park]);
    expect(r.ok && r.preview[0]).toMatchObject({ action: "replace", time: "7:30 PM" });
    expect(r.ok && r.days[0].slots.find((s) => s.name === "Burj Park")?.time).toBe("7:30 PM");
  });
});
