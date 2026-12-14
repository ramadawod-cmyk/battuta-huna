import { describe, expect, it } from "vitest";
import {
  injectSharePreview,
  isShareToken,
  localMonthYear,
  monthYearOnly,
  publicDateLabel,
  sharePreviewText,
  shareUrl,
  whatsappShareUrl,
} from "./tripSharing";

describe("publicDateLabel", () => {
  it("redacts an exact date range down to duration + month/year", () => {
    expect(publicDateLabel({ dates: "Sep 13 – Sep 16, 2026", duration: 4 })).toBe("4 days · September 2026");
  });

  it("never contains the exact day numbers from the original range", () => {
    const label = publicDateLabel({ dates: "Sep 13 – Sep 16, 2026", duration: 4 });
    expect(label).not.toContain("13");
    expect(label).not.toContain("16");
  });

  it("handles the flexible-month label the same way as an exact range", () => {
    expect(publicDateLabel({ dates: "September 2026 (flexible)", duration: 4 })).toBe("4 days · September 2026");
  });

  it("pluralizes a single day correctly", () => {
    expect(publicDateLabel({ dates: "Sep 13, 2026", duration: 1 })).toBe("1 day · September 2026");
  });

  it("falls back to duration alone when no month can be parsed", () => {
    expect(publicDateLabel({ dates: "sometime soon", duration: 5 })).toBe("5 days");
  });

  it("falls back to duration alone when dates is missing", () => {
    expect(publicDateLabel({ dates: null, duration: 3 })).toBe("3 days");
    expect(publicDateLabel({ duration: 3 })).toBe("3 days");
  });

  it("falls back to a generic label when neither dates nor duration are usable", () => {
    expect(publicDateLabel({ dates: null, duration: null })).toBe("Dates flexible");
    expect(publicDateLabel({})).toBe("Dates flexible");
  });

  it("shows just the month/year when duration is missing but dates parse", () => {
    expect(publicDateLabel({ dates: "September 2026 (flexible)", duration: null })).toBe("September 2026");
  });
});

describe("shareUrl", () => {
  it("builds a /shared/:shareToken URL from the given origin", () => {
    expect(shareUrl("https://battutahuna.com", "Xy_9-abcdefghijklmn")).toBe("https://battutahuna.com/shared/Xy_9-abcdefghijklmn");
  });
});

describe("monthYearOnly", () => {
  it("keeps only the month and year", () => {
    expect(monthYearOnly("Sep 13 – Sep 16, 2026")).toBe("September 2026");
    expect(monthYearOnly("September 2026 (flexible)")).toBe("September 2026");
  });

  it("is null with nothing to show", () => {
    expect(monthYearOnly(null)).toBeNull();
    expect(monthYearOnly("soon")).toBeNull();
  });
});

describe("localMonthYear", () => {
  it("writes the month in the reader's language", () => {
    expect(localMonthYear("January 2027", "en")).toBe("January 2027");
    expect(localMonthYear("January 2027", "ar")).toContain("2027");
    expect(localMonthYear("January 2027", "ar")).not.toContain("January");
    expect(localMonthYear("soon", "ar")).toBe("soon");
  });
});

describe("isShareToken", () => {
  it("accepts share keys and rejects anything else", () => {
    expect(isShareToken("q3Zk_9-AbCdEfGhIjKlMn")).toBe(true);
    expect(isShareToken("1efa4b2da2784399b5625278df0bba7e")).toBe(true);
    expect(isShareToken("short")).toBe(false);
    expect(isShareToken("abc&is_public=eq.false0000")).toBe(false);
    expect(isShareToken(undefined)).toBe(false);
  });
});

describe("whatsappShareUrl", () => {
  it("puts the whole message in the link", () => {
    expect(whatsappShareUrl("A trip\nhttps://x.test/shared/abc")).toBe("https://wa.me/?text=A%20trip%0Ahttps%3A%2F%2Fx.test%2Fshared%2Fabc");
  });
});

describe("sharePreviewText", () => {
  const days = [
    { label: "Old town & Alcazaba", labelAr: "المدينة القديمة والقصبة", city: "Malaga" },
    { label: "Day trip to Granada", labelAr: "رحلة إلى غرناطة", city: "Malaga" },
  ];

  it("names the planner, the length and the city in English", () => {
    const text = sharePreviewText({ city: "Malaga", duration: 2, days, plannerName: "Rama", language: "en" });
    expect(text.title).toBe("Rama's 2-day trip to Malaga");
    expect(text.description).toBe("Day 1: Old town & Alcazaba · Day 2: Day trip to Granada · Planned with Battuta");
  });

  it("writes Arabic with the Arabic day titles", () => {
    const text = sharePreviewText({ city: "Malaga", duration: 2, days, language: "ar" });
    expect(text.title).toBe("رحلة إلى Malaga · يومان");
    expect(text.description).toContain("اليوم 1: المدينة القديمة والقصبة");
  });

  it("doesn't repeat a day number the title already has", () => {
    const text = sharePreviewText({ city: "Dubai", duration: 1, days: [{ label: "Day 1 — Old Dubai", labelAr: "اليوم ١ — دبي القديمة" }], language: "en" });
    expect(text.description).toBe("Day 1: Old Dubai · Planned with Battuta");
    expect(sharePreviewText({ city: "Dubai", days: [{ label: "x", labelAr: "اليوم ١ — دبي القديمة" }], language: "ar" }).description).toContain("اليوم 1: دبي القديمة");
  });

  it("lists every city of a multi-city trip once", () => {
    const text = sharePreviewText({
      city: "Malaga",
      duration: 3,
      days: [{ city: "Malaga" }, { city: "Granada" }, { city: "Granada" }],
      language: "en",
    });
    expect(text.title).toBe("A 3-day trip to Malaga & Granada");
  });
});

describe("injectSharePreview", () => {
  const html = "<html><head>\n    <title>Battuta — Your Travel AI Agent</title>\n  </head><body></body></html>";

  it("replaces the title and adds the preview tags", () => {
    const out = injectSharePreview(html, { title: "A trip", description: "Day 1", image: "https://img.test/a.jpg", language: "en" }, "https://x.test/shared/abc");
    expect(out).toContain("<title>A trip</title>");
    expect(out).toContain('<meta property="og:image" content="https://img.test/a.jpg">');
    expect(out).toContain('<meta property="og:url" content="https://x.test/shared/abc">');
    expect(out.indexOf("og:title")).toBeLessThan(out.indexOf("</head>"));
  });

  it("escapes what the planner typed", () => {
    const out = injectSharePreview(html, { title: 'Sam "<b>"', description: "x", image: null, language: "en" }, "https://x.test/");
    expect(out).toContain("<title>Sam &quot;&lt;b&gt;&quot;</title>");
    expect(out).not.toContain("og:image");
  });
});
