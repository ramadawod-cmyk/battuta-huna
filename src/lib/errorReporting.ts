/*
 * Error alerts for the app (M6): uncaught errors, and the failures passed to reportError, go to
 * Sentry, which emails the team. Off until the site has VITE_SENTRY_DSN; Sentry is then loaded on
 * its own, after the app has started. Nothing personal is sent (no IP, no request bodies).
 */

type SentryModule = typeof import("@sentry/react");
let sentry: SentryModule | null = null;
const queued: [unknown, Record<string, unknown>][] = [];

export function initErrorReporting(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn || typeof window === "undefined") return;
  const host = window.location.hostname;
  import("@sentry/react")
    .then((module) => {
      module.init({
        dsn,
        environment: host === "battutahuna.com" || host === "www.battutahuna.com" ? "production" : host === "localhost" ? "local" : "staging",
        sendDefaultPii: false,
        // Errors only: no performance tracing or session replay.
        tracesSampleRate: 0,
        // Browser extensions and blocked third-party scripts aren't ours to fix.
        ignoreErrors: ["ResizeObserver loop", "Non-Error promise rejection captured", "Failed to register a ServiceWorker"],
      });
      sentry = module;
      for (const [err, context] of queued.splice(0)) reportError(err, context);
    })
    .catch(() => {});
}

/** Reports a failure the app caught (a trip that didn't save, an AI call that failed). */
export function reportError(err: unknown, context: Record<string, unknown> = {}): void {
  if (!import.meta.env.VITE_SENTRY_DSN) return;
  if (!sentry) {
    if (queued.length < 20) queued.push([err, context]);
    return;
  }
  sentry.withScope((scope) => {
    scope.setExtras(context);
    if (typeof context.where === "string") scope.setTag("where", context.where);
    if (err instanceof Error) sentry!.captureException(err);
    else sentry!.captureMessage(String(err), "error");
  });
}
