import { beforeEach, describe, expect, it, vi } from "vitest";

// The AI and database proxies are mocked: these tests only check when generation runs.
const db = vi.fn();
const aiTask = vi.fn();
vi.mock("./api", () => ({ db: (...args: unknown[]) => db(...args), aiTask: (...args: unknown[]) => aiTask(...args) }));
vi.mock("./analytics", () => ({ track: () => {} }));

const { ensureCitySites } = await import("./sites");
const { ensureCityActivities } = await import("./activities");

function cachedSites(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `s${i}`,
    city_id: "trabzon",
    name: `Place ${i}`,
    category: "History",
    tags: [],
    description: "A place",
    lat: 41 + i * 0.01,
    lng: 39.7,
    must_see: false,
    duration_minutes: 60,
    name_ar: "مكان",
  }));
}

function cachedActivities(count: number) {
  return cachedSites(count).map((s) => ({ ...s, activity_type: "Shopping", must_do: false }));
}

function fakeDb(state: { sites?: unknown[]; activities?: unknown[]; generation?: Record<string, string | null> | null }) {
  db.mockImplementation(async (action: string) => {
    if (action === "getSites") return state.sites ?? [];
    if (action === "getActivities") return state.activities ?? [];
    if (action === "getCityGeneration") return state.generation ?? null;
    return null;
  });
}

const poiReply = (name: string) =>
  JSON.stringify([{ name, nameAr: "x", category: "History", tags: [], description: "d", descriptionAr: "d", lat: 42, lng: 40, mustSee: false, durationMinutes: 60 }]);

beforeEach(() => {
  db.mockReset();
  aiTask.mockReset();
});

describe("ensureCitySites", () => {
  it("doesn't regenerate a short city that already had its generation pass", async () => {
    fakeDb({ sites: cachedSites(13), generation: { sites_generated_at: "2026-12-13T09:00:00Z", activities_generated_at: null } });
    const sites = await ensureCitySites("trabzon", "Trabzon", "turkey", "Turkey");
    expect(sites).toHaveLength(13);
    expect(aiTask.mock.calls.filter(([task]) => task === "poiBatch")).toHaveLength(0);
  });

  it("generates a short city once and records it", async () => {
    fakeDb({ sites: cachedSites(3), generation: { sites_generated_at: null, activities_generated_at: null } });
    let n = 0;
    aiTask.mockImplementation(async (task: string) => (task === "poiBatch" ? poiReply(`New ${n++}`) : "[]"));
    await ensureCitySites("trabzon", "Trabzon", "turkey", "Turkey");
    expect(aiTask.mock.calls.filter(([task]) => task === "poiBatch").length).toBeGreaterThan(0);
    expect(db).toHaveBeenCalledWith("markCityGenerated", { cityId: "trabzon", kind: "sites" });
  });

  it("falls back to the old top-up when the marker can't be read", async () => {
    fakeDb({ sites: cachedSites(13), generation: null });
    aiTask.mockResolvedValue("[]");
    await ensureCitySites("trabzon", "Trabzon", "turkey", "Turkey");
    expect(aiTask.mock.calls.filter(([task]) => task === "poiBatch").length).toBeGreaterThan(0);
  });
});

describe("ensureCityActivities", () => {
  it("doesn't regenerate activities once generated, however few there are", async () => {
    fakeDb({ activities: cachedActivities(5), generation: { sites_generated_at: null, activities_generated_at: "2026-12-13T09:00:00Z" } });
    const activities = await ensureCityActivities("trabzon", "Trabzon", "turkey", "Turkey");
    expect(activities).toHaveLength(5);
    expect(aiTask.mock.calls.filter(([task]) => task === "activityBatch")).toHaveLength(0);
  });

  it("records the pass even when a city has no activities of some types", async () => {
    fakeDb({ activities: [], generation: null });
    aiTask.mockResolvedValue("[]");
    await ensureCityActivities("trabzon", "Trabzon", "turkey", "Turkey");
    expect(db).toHaveBeenCalledWith("markCityGenerated", { cityId: "trabzon", kind: "activities" });
  });
});

describe("saving a generation pass", () => {
  const savedSites = () => db.mock.calls.filter(([action]) => action === "upsertSites").flatMap(([, data]) => data.sites);
  const reply = (name: string, lat: number, lng: number) =>
    JSON.stringify([{ name, nameAr: "x", category: "Nature", tags: [], description: "d", descriptionAr: "d", lat, lng, mustSee: false, durationMinutes: 60 }]);

  it("doesn't save a place twice under a different name, or again when it's already cached", async () => {
    fakeDb({ sites: [{ ...cachedSites(1)[0], name: "Trabzon Castle", lat: 41.0054, lng: 39.723 }], generation: null });
    const replies = [
      reply("Uzungöl", 40.6218, 40.2797),
      reply("Uzungöl Lake", 40.6181, 40.2953),
      reply("Trabzon Castle (İçkale)", 41.0054, 39.7178),
      reply("Sümela Monastery", 40.6931, 39.6594),
    ];
    let n = 0;
    aiTask.mockImplementation(async (task: string) => (task === "poiBatch" ? replies[n++] ?? "[]" : "[]"));
    await ensureCitySites("trabzon", "Trabzon", "turkey", "Turkey");
    expect(savedSites().map((s: { name: string }) => s.name).sort()).toEqual(["Sümela Monastery", "Uzungöl"]);
  });

  it("doesn't mark the city generated when a rate limit cut the pass short", async () => {
    fakeDb({ sites: [], generation: null });
    let n = 0;
    aiTask.mockImplementation(async (task: string) => {
      if (task !== "poiBatch") return "[]";
      if (n++ >= 6) throw new Error("rate limited");
      return reply(`Place ${n}`, 41 + n * 0.1, 39.7);
    });
    await ensureCitySites("trabzon", "Trabzon", "turkey", "Turkey");
    expect(savedSites()).toHaveLength(6);
    expect(db).not.toHaveBeenCalledWith("markCityGenerated", expect.anything());
  });

  it("doesn't mark activities generated when most activity batches failed", async () => {
    fakeDb({ activities: [], generation: null });
    aiTask.mockRejectedValue(new Error("rate limited"));
    await ensureCityActivities("trabzon", "Trabzon", "turkey", "Turkey");
    expect(db).not.toHaveBeenCalledWith("markCityGenerated", expect.anything());
  });
});

describe("ensureCityTips", () => {
  const tipReply = (key: string) => JSON.stringify({ [key]: "Tip.", [`${key}_ar`]: "نصيحة." });

  it("saves a full guide", async () => {
    fakeDb({});
    aiTask.mockImplementation(async (_task: string, input: { key: string }) => tipReply(input.key));
    const { ensureCityTips } = await import("./cityTips");
    await ensureCityTips("trabzon", "Trabzon");
    expect(db).toHaveBeenCalledWith("saveCityTips", expect.objectContaining({ cityId: "trabzon" }));
  });

  it("shows but doesn't save a guide missing several sections", async () => {
    fakeDb({});
    let n = 0;
    aiTask.mockImplementation(async (_task: string, input: { key: string }) => {
      if (n++ < 3) throw new Error("rate limited");
      return tipReply(input.key);
    });
    const { ensureCityTips } = await import("./cityTips");
    const tips = await ensureCityTips("trabzon", "Trabzon");
    expect(Object.keys(tips ?? {}).filter((k) => !k.endsWith("_ar"))).toHaveLength(5);
    expect(db).not.toHaveBeenCalledWith("saveCityTips", expect.anything());
  });
});
