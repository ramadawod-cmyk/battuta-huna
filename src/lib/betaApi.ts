import { getDeviceId } from "./device";
import { visitSource } from "./beta";

/* The app's side of netlify/functions/beta.ts (M7: waitlist, invites, feedback). */

async function post(action: string, data: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch("/.netlify/functions/beta", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-device-id": getDeviceId() },
    body: JSON.stringify({ action, ...data }),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw Object.assign(new Error(String(body.error || `Request failed (${res.status})`)), { code: body.code });
  return body;
}

const SOURCE_KEY = "bh_visit_source";

/** Remembers where this visit came from, before the link's parameters are tidied away. */
export function rememberVisitSource(): void {
  try {
    if (sessionStorage.getItem(SOURCE_KEY)) return;
    sessionStorage.setItem(SOURCE_KEY, JSON.stringify(visitSource(window.location.search, document.referrer)));
  } catch {
    // Storage blocked: the sign-up goes without a source.
  }
}

function rememberedSource(): { source: string | null; campaign: string | null } {
  try {
    return JSON.parse(sessionStorage.getItem(SOURCE_KEY) || "null") ?? { source: null, campaign: null };
  } catch {
    return { source: null, campaign: null };
  }
}

export async function joinWaitlist(email: string, country: string | null, language: string): Promise<void> {
  await post("joinWaitlist", { email, country, language, ...rememberedSource() });
}

/** Whether an invite lets this device in; "offline" when the check couldn't be made. */
export async function checkInvite(code: string): Promise<"valid" | "invalid" | "expired" | "used" | "offline"> {
  try {
    const body = await post("checkInvite", { code });
    return body.valid ? "valid" : ((body.reason as "invalid" | "expired" | "used") ?? "invalid");
  } catch (err) {
    return (err as { code?: unknown }).code === undefined ? "offline" : "invalid";
  }
}

export type PlaceProblem = "closed" | "wrong_location" | "duplicate" | "wrong_info" | "other";

export async function sendFeedback(data: {
  context: "trip_built" | "general" | "place_problem";
  tripId?: string;
  rating?: number;
  comment?: string;
  language: string;
  cityId?: string;
  siteName?: string;
  reason?: PlaceProblem;
}): Promise<void> {
  await post("sendFeedback", data);
}
