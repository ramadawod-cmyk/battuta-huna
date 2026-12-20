import mixpanel from "mixpanel-browser";
import { getDeviceId } from "./device";
import { visitSource } from "./beta";

// Separate Mixpanel projects per environment, routed by hostname — mirrors the legacy PWA's
// approach exactly (see index.html in the original repo) so staging/production data doesn't mix.
// Anything other than the production domain (staging, deploy previews, localhost) uses the
// staging project (EU-hosted) so dev traffic never lands in production analytics.
const IS_PROD_HOST =
  typeof window !== "undefined" &&
  (window.location.hostname === "battutahuna.com" || window.location.hostname === "www.battutahuna.com");

const PROD_TOKEN = "e0877cc6897cf577dfffa5f90a714689";
const STAGING_TOKEN = "49d14e14d53337e935ad6f811a7973dd";

let initialized = false;

export function initAnalytics(): void {
  if (initialized) return;
  initialized = true;
  mixpanel.init(IS_PROD_HOST ? PROD_TOKEN : STAGING_TOKEN, {
    track_pageview: false, // SPA — screens tracked manually via track('View Screen', ...)
    persistence: "localStorage",
    ignore_dnt: false,
    ...(IS_PROD_HOST ? {} : { api_host: "https://api-eu.mixpanel.com" }),
  });

  const deviceId = getDeviceId();
  mixpanel.register({ device_id: deviceId });
  // Which channel and video brought this visitor (?src= / ?v= on the link, or the referring site):
  // the first one is kept for the person, every later visit's for its own events.
  const { source, campaign } = visitSource(window.location.search, document.referrer);
  if (source || campaign) {
    mixpanel.register({ visit_source: source, visit_campaign: campaign });
    mixpanel.register_once({ first_source: source, first_campaign: campaign });
  } else {
    mixpanel.unregister("visit_source");
    mixpanel.unregister("visit_campaign");
  }
  // identify() with no argument must be called before any people.* call, or the SDK no-ops them.
  mixpanel.identify();
  mixpanel.people.set_once({ "First Visit": new Date().toISOString(), "Device ID": deviceId });
}

/** The first visit's source and campaign, kept by register_once above; saved on the profile at sign-up. */
export function firstTouch(): { source?: string; campaign?: string } {
  if (!initialized) return {};
  const source = mixpanel.get_property("first_source");
  const campaign = mixpanel.get_property("first_campaign");
  return { source: typeof source === "string" ? source : undefined, campaign: typeof campaign === "string" ? campaign : undefined };
}

export function identifyUser(user: { id: string; email?: string }): void {
  mixpanel.identify(user.id);
  mixpanel.people.set({ $email: user.email, email: user.email });
}

export function resetAnalytics(): void {
  mixpanel.reset();
}

export function track(event: string, props?: Record<string, unknown>): void {
  mixpanel.track(event, props);
}
