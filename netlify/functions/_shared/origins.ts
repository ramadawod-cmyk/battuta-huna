/*
 * The browser origins Netlify functions accept requests from. Browsers always send Origin on a
 * cross-site POST, so this stops other websites from calling the functions; a script can fake it,
 * which is what each function's own limits are for.
 */
const DEFAULT_ORIGINS = ["https://battutahuna.com", "https://www.battutahuna.com", "https://staging.battutahuna.com"];

export function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  const allowed = new Set(DEFAULT_ORIGINS);
  // Netlify sets these to this deploy's own URLs (production, branch deploy, deploy preview).
  for (const key of ["URL", "DEPLOY_PRIME_URL", "DEPLOY_URL"]) {
    const value = process.env[key];
    if (value) allowed.add(value.replace(/\/$/, ""));
  }
  for (const o of (process.env.ALLOWED_ORIGINS || "").split(",")) {
    if (o.trim()) allowed.add(o.trim().replace(/\/$/, ""));
  }
  return allowed.has(origin);
}
