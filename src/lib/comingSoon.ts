// Production shows a "coming soon" holding page until the first public version is ready.
// It is decided by hostname so the same code can be promoted from staging to main unchanged:
// staging.battutahuna.com, deploy previews and localhost keep the full app.
// To launch, empty this list (or delete the check in main.tsx).
const COMING_SOON_HOSTS = new Set([
  "battutahuna.com",
  "www.battutahuna.com",
  "battutahuna.netlify.app",
  "main--battutahuna.netlify.app",
]);

export function isComingSoonHost(hostname: string): boolean {
  return COMING_SOON_HOSTS.has(hostname.toLowerCase());
}
