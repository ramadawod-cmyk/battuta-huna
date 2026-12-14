const FULL_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const MONTH_ABBR_TO_FULL: Record<string, string> = {
  Jan: "January", Feb: "February", Mar: "March", Apr: "April",
  May: "May", Jun: "June", Jul: "July", Aug: "August",
  Sep: "September", Oct: "October", Nov: "November", Dec: "December",
};

/**
 * Redacts a trip's `dates` label down to month + year for the public share view -- an exact date
 * range on a page anyone can open is a "this home is empty on these dates" signal, so the shared
 * page never shows it. Parses both formats PlanDatePicker produces ("Sep 13 – Sep 16, 2026" and
 * "September 2026 (flexible)") plus falls back gracefully for anything else (missing dates, a
 * format this doesn't recognize) rather than accidentally leaking the raw string.
 */
export function publicDateLabel(trip: { dates?: string | null; duration?: number | null }): string {
  const duration = trip.duration && trip.duration > 0 ? trip.duration : null;
  const durationLabel = duration ? `${duration} day${duration === 1 ? "" : "s"}` : null;
  const monthYear = monthYearOnly(trip.dates);
  if (durationLabel && monthYear) return `${durationLabel} · ${monthYear}`;
  return monthYear || durationLabel || "Dates flexible";
}

/**
 * Just the month and year of a trip's dates label ("September 2026"), or null when it has neither.
 * The server sends only this to the shared page when the planner keeps the dates hidden.
 */
export function monthYearOnly(dates: string | null | undefined): string | null {
  const text = dates?.trim();
  if (!text) return null;
  const year = text.match(/\b(20\d{2})\b/)?.[1];
  const fullMonth = FULL_MONTHS.find((m) => text.includes(m));
  const abbrMatch = text.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/);
  const month = fullMonth || (abbrMatch ? MONTH_ABBR_TO_FULL[abbrMatch[1]] : undefined);
  return [month, year].filter(Boolean).join(" ") || null;
}

/** "September 2026" in the reader's language ("سبتمبر 2026"); anything else is returned as it is. */
export function localMonthYear(monthYear: string, language: ShareLanguage): string {
  const m = /^([A-Za-z]+) (20\d{2})$/.exec(monthYear);
  const index = m ? FULL_MONTHS.indexOf(m[1]) : -1;
  if (!m || index < 0) return monthYear;
  return new Date(Number(m[2]), index, 15).toLocaleDateString(language === "ar" ? "ar-u-nu-latn" : "en", { month: "long", year: "numeric" });
}

/**
 * A trip's share key: random and separate from the trip id, so a link can be turned off (the key is
 * cleared) and replaced without touching the trip. Made on the server (supabase-proxy updateSharing).
 */
export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function isShareToken(value: unknown): value is string {
  return typeof value === "string" && SHARE_TOKEN_PATTERN.test(value);
}

/** The public link to a shared trip. */
export function shareUrl(origin: string, shareToken: string): string {
  return `${origin}/shared/${shareToken}`;
}

/** Opens WhatsApp (the app on phones, WhatsApp Web elsewhere) with the message ready to send. */
export function whatsappShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** A day title without the "Day 1 —" / "اليوم 1 —" it often starts with, for places that number days themselves. */
export function stripDayPrefix(label: string | null | undefined): string {
  return (label || "").replace(/^\s*(day|اليوم)\s*[0-9٠-٩]+\s*[—–:\-]\s*/i, "").trim();
}

export type ShareLanguage = "en" | "ar";

type PreviewDay = { label?: string | null; labelAr?: string | null; city?: string | null };

export type SharePreviewInput = {
  city: string;
  duration?: number | null;
  days?: PreviewDay[] | null;
  plannerName?: string | null;
  language: ShareLanguage;
};

function arabicDays(n: number): string {
  if (n === 1) return "يوم واحد";
  if (n === 2) return "يومان";
  return `${n} ${n <= 10 ? "أيام" : "يومًا"}`;
}

/** The trip's cities in visiting order ("Malaga & Granada"), from its days, else its main city. */
function citiesLabel(input: SharePreviewInput): string {
  const cities: string[] = [];
  for (const day of input.days || []) {
    if (day.city && !cities.includes(day.city)) cities.push(day.city);
  }
  if (cities.length === 0) cities.push(input.city);
  return cities.join(input.language === "ar" ? " و" : " & ");
}

/**
 * The title and description of a shared trip's link preview (WhatsApp, iMessage), in the language
 * the planner shared it in. Short enough for WhatsApp, which cuts a description at about 2 lines.
 */
export function sharePreviewText(input: SharePreviewInput): { title: string; description: string } {
  const ar = input.language === "ar";
  const n = input.duration && input.duration > 0 ? Math.round(input.duration) : null;
  const where = citiesLabel(input);
  const name = input.plannerName?.trim() || null;
  let title: string;
  if (ar) {
    title = name ? `رحلة ${name} إلى ${where}` : `رحلة إلى ${where}`;
    if (n) title += ` · ${arabicDays(n)}`;
  } else if (n) {
    title = name ? `${name}'s ${n}-day trip to ${where}` : `A ${n}-day trip to ${where}`;
  } else {
    title = name ? `${name}'s trip to ${where}` : `A trip to ${where}`;
  }
  const dayLines = (input.days || [])
    .map((d, i) => {
      const label = stripDayPrefix(ar ? d.labelAr || d.label : d.label);
      return label ? `${ar ? "اليوم" : "Day"} ${i + 1}: ${label}` : null;
    })
    .filter(Boolean)
    .join(" · ");
  const tail = ar ? "خُطّطت مع بطوطة" : "Planned with Battuta";
  const description = dayLines ? `${dayLines.length > 180 ? dayLines.slice(0, 179).trimEnd() + "…" : dayLines} · ${tail}` : tail;
  return { title, description };
}

/** The message that goes with the link when the planner shares it. */
export function shareMessage(title: string, url: string): string {
  return `${title}\n${url}`;
}

export type SharePreview = { title: string; description: string; image: string | null; language: ShareLanguage };

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Puts a shared trip's preview into the app's HTML: its title, and the Open Graph tags WhatsApp
 * and iMessage read before any JavaScript runs (see netlify/edge-functions/shared-trip-preview.ts).
 */
export function injectSharePreview(html: string, preview: SharePreview, pageUrl: string): string {
  const title = escapeHtml(preview.title);
  const description = escapeHtml(preview.description);
  const tags = [
    `<meta name="description" content="${description}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Battuta">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${escapeHtml(pageUrl)}">`,
    `<meta property="og:locale" content="${preview.language === "ar" ? "ar_SA" : "en_US"}">`,
    preview.image ? `<meta property="og:image" content="${escapeHtml(preview.image)}">` : null,
    `<meta name="twitter:card" content="${preview.image ? "summary_large_image" : "summary"}">`,
  ].filter(Boolean);
  const withTitle = /<title>[\s\S]*?<\/title>/.test(html)
    ? html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${title}</title>`)
    : html;
  return withTitle.replace("</head>", () => `    ${tags.join("\n    ")}\n  </head>`);
}

const SHARED_VISIT_KEY = "bh_shared_trip_visit";
const SHARED_VISIT_DAYS = 30;

/** Remembers on this device that someone opened a shared trip, to see if they go on to plan their own. */
export function rememberSharedVisit(): void {
  try {
    localStorage.setItem(SHARED_VISIT_KEY, String(Date.now()));
  } catch {
    // Storage can be unavailable (private browsing); the event just isn't attributed.
  }
}

/** Whether this device opened a shared trip in the last 30 days. */
export function cameFromSharedTrip(): boolean {
  try {
    const at = Number(localStorage.getItem(SHARED_VISIT_KEY));
    return at > 0 && Date.now() - at < SHARED_VISIT_DAYS * 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}
