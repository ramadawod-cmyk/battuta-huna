import { authApi } from "./api";
import { firstTouch } from "./analytics";

// What the sign-in form collects is kept here until the sign-in finishes, whichever way it does:
// the code typed in the app, or the link opened from the email (which may reload the app).
const PENDING_KEY = "bh_pending_profile";

export type PendingProfile = {
  name?: string;
  marketingConsent: boolean;
  language: "en" | "ar";
  signupSource: string;
};

/** The visitor's country from their browser language ("ar-SA" → "SA"), when it names one. */
export function browserCountry(): string | undefined {
  const tag = typeof navigator !== "undefined" ? navigator.language : "";
  const region = tag?.split("-")[1];
  return region && /^[A-Za-z]{2}$/.test(region) ? region.toUpperCase() : undefined;
}

export function rememberPendingProfile(profile: PendingProfile): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(profile));
  } catch {
    // Storage full or blocked: the profile is then saved only when the code is typed in this tab.
  }
}

function takePendingProfile(): PendingProfile | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    localStorage.removeItem(PENDING_KEY);
    return raw ? (JSON.parse(raw) as PendingProfile) : null;
  } catch {
    return null;
  }
}

/** Saves the remembered profile to the new account. Never blocks or fails the sign-in itself. */
export function flushPendingProfile(accessToken: string): void {
  const pending = takePendingProfile();
  if (!pending) return;
  const { source, campaign } = firstTouch();
  authApi("saveProfile", {
    accessToken,
    profile: {
      ...pending,
      country: browserCountry(),
      firstSource: source,
      firstCampaign: campaign,
    },
  }).catch(() => {});
}
