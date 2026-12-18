/*
 * M7 beta helpers shared by the app and netlify/functions/beta.ts: the waitlist's email and source,
 * and beta invite codes. No browser or network code.
 */

export const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;

export const WAITLIST_COUNTRIES = ["SA", "AE", "KW", "QA", "BH", "OM", "EG", "JO", "OTHER"] as const;
export type WaitlistCountry = (typeof WAITLIST_COUNTRIES)[number];

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  // Deliberately simple: one @, a dot in the domain, no spaces. The address is confirmed by use.
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : null;
}

export function isInviteCode(value: unknown): value is string {
  return typeof value === "string" && INVITE_CODE_PATTERN.test(value);
}

const REFERRER_SOURCES: [RegExp, string][] = [
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"],
  [/(^|\.)(facebook\.com|fb\.com)$/, "facebook"],
  [/(^|\.)(x\.com|twitter\.com|t\.co)$/, "x"],
  [/(^|\.)snapchat\.com$/, "snapchat"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "whatsapp"],
  [/(^|\.)google\./, "google"],
];

const clean = (value: string | null | undefined, max = 60) =>
  (value || "").trim().toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, max) || null;

/**
 * Where a visitor came from: the link's src / utm_source and v / utm_campaign (put these on the
 * links in bios and video descriptions, e.g. battutahuna.com/?src=tiktok&v=petra), or else the
 * referring site.
 */
export function visitSource(search: string, referrer: string): { source: string | null; campaign: string | null } {
  const params = new URLSearchParams(search);
  const campaign = clean(params.get("v") || params.get("utm_campaign"));
  let source = clean(params.get("src") || params.get("utm_source"));
  if (!source && referrer) {
    try {
      const host = new URL(referrer).hostname.toLowerCase();
      source = REFERRER_SOURCES.find(([pattern]) => pattern.test(host))?.[1] ?? clean(host);
    } catch {
      // Not a URL: no source.
    }
  }
  return { source, campaign };
}
