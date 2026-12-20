import { authApi } from "./api";

/*
 * "Continue with Google" without leaving the page (M8: sign-in never interrupts the trip).
 *
 * Google opens in a popup that comes back to /auth?popup=google with the session in the address.
 * The app there saves it (session.ts's link handling, the same as an email link) and closes. The
 * session lands in storage this page shares, and AuthContext picks it up from the storage event:
 * that works even when Google's security settings cut the popup off from this page, which they
 * often do. If the browser blocks the popup, the whole page goes to Google and comes back to where
 * it was instead.
 *
 * Not offered in the home-screen app: on iPhone it has its own storage, separate from the browser
 * window Google would open in, so the session would land in the wrong place.
 */

export const GOOGLE_POPUP_PARAM = "popup";
export const GOOGLE_POPUP_VALUE = "google";
/** Added to the return address of a full-page Google sign-in, so analytics can tell it apart. */
export const GOOGLE_RETURN_PARAM = "signed_in_with";

export function canUseGoogle(): boolean {
  if (typeof window === "undefined") return false;
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return !standalone;
}

async function googleUrl(redirectTo: string): Promise<string> {
  const { url } = await authApi("googleUrl", { redirectTo });
  if (typeof url !== "string") throw new Error("No Google address");
  return url;
}

/** Starts Google sign-in. Returns "popup" or "redirect" (the page is about to leave). */
export async function startGoogleSignIn(): Promise<"popup" | "redirect"> {
  // Opened straight away, inside the click, or browsers block it; the address follows.
  const popup = window.open("", "bh-google", "width=480,height=640");
  if (!popup) {
    const back = new URL(window.location.href);
    back.searchParams.set(GOOGLE_RETURN_PARAM, "google");
    window.location.href = await googleUrl(back.href);
    return "redirect";
  }
  try {
    popup.location.href = await googleUrl(`${window.location.origin}/auth?${GOOGLE_POPUP_PARAM}=${GOOGLE_POPUP_VALUE}`);
  } catch (err) {
    popup.close();
    throw err;
  }
  return "popup";
}

/** True on the page Google returns to inside the popup. */
export function isGooglePopupReturn(): boolean {
  return new URLSearchParams(window.location.search).get(GOOGLE_POPUP_PARAM) === GOOGLE_POPUP_VALUE;
}

/** True when a full-page Google sign-in just came back (and drops the marker from the address). */
export function takeGoogleReturnMarker(): boolean {
  const url = new URL(window.location.href);
  if (url.searchParams.get(GOOGLE_RETURN_PARAM) !== "google") return false;
  url.searchParams.delete(GOOGLE_RETURN_PARAM);
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  return true;
}
