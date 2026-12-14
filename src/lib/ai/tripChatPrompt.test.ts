import { describe, expect, it } from "vitest";
import { TRIP_CHAT_HISTORY_LIMIT, buildTripChatMessages, buildTripChatSystem, describeItinerary } from "./tripChatPrompt";

const days = [
  {
    day: 1,
    city: "Dubai",
    label: "Old Dubai",
    slots: [
      { time: "9:00 AM", name: "Al Fahidi Historic District", category: "Historic District", durationMinutes: 90 },
      { time: "11:00 AM", name: "Removed place", category: "Museum", _removed: true },
      { time: "2:00 PM", name: "Gold Souk", category: "Market" },
    ],
  },
  { day: 2, label: "Rest", slots: [] },
];

describe("describeItinerary", () => {
  it("lists every kept stop under its day, skipping removed ones", () => {
    const out = describeItinerary(days);
    expect(out).toContain("Day 1 (Dubai) - Old Dubai");
    expect(out).toContain("9:00 AM  Al Fahidi Historic District [Historic District], about 90 min");
    expect(out).toContain("2:00 PM  Gold Souk [Market]");
    expect(out).not.toContain("Removed place");
    expect(out).toContain("Day 2 - Rest\n  (free day)");
  });

  it("copes with missing or malformed days", () => {
    expect(describeItinerary(null)).toBe("(no days planned yet)");
    expect(describeItinerary([{ slots: "nope" }])).toContain("Day ?");
  });
});

describe("buildTripChatSystem", () => {
  it("includes the trip facts, the itinerary and the travel-only and no-silent-edit rules", () => {
    const system = buildTripChatSystem(
      { city: "Dubai", dates: "March", duration: 2, group_type: "family", pace: "relaxed", budget: null, traveler_notes: "kids aged 5 and 8", days },
      new Date("2026-12-14T10:00:00Z"),
    );
    expect(system).toContain("Destination: Dubai");
    expect(system).toContain("Travelling as: family");
    expect(system).toContain("kids aged 5 and 8");
    expect(system).toContain("Gold Souk");
    expect(system).toContain("Today is 2026-12-14");
    expect(system).toContain("not travel");
    expect(system).toContain("Never claim the plan has been changed");
    expect(system).not.toContain("Budget:");
    expect(system).toContain("same language as the traveller's latest message");
    expect(system).toContain("If it is unclear, use English");
  });

  it("falls back to Arabic for an Arabic app", () => {
    const system = buildTripChatSystem(
      { city: "Dubai", dates: null, duration: null, group_type: null, pace: null, budget: null, traveler_notes: null, days },
      new Date(),
      "ar",
    );
    expect(system).toContain("If it is unclear, use Arabic");
  });
});

describe("buildTripChatMessages", () => {
  it("adds the new message after the history", () => {
    const out = buildTripChatMessages(
      [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
      ],
      "what's near day 2?",
    );
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(out[2].content).toBe("what's near day 2?");
  });

  it("joins consecutive messages from the same side and starts with the traveller", () => {
    const out = buildTripChatMessages(
      [
        { role: "assistant", content: "welcome" },
        { role: "user", content: "a" },
      ],
      "b",
    );
    expect(out).toEqual([{ role: "user", content: "a\n\nb" }]);
  });

  it("keeps only the most recent history", () => {
    const history = Array.from({ length: 50 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: String(i),
    }));
    const out = buildTripChatMessages(history, "new");
    expect(out.length).toBeLessThanOrEqual(TRIP_CHAT_HISTORY_LIMIT + 1);
    expect(out[out.length - 1].content).toBe("new");
    expect(out[0].role).toBe("user");
  });
});
