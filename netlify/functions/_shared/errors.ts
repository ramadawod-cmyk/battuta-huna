import * as Sentry from "@sentry/node";

/*
 * Error alerts for the Netlify functions (M6): an exception, or any 5xx answer, is sent to Sentry,
 * which emails the team. Off until the site has a SENTRY_DSN setting. Nothing personal is sent:
 * no request bodies, headers or IP addresses, only the error, the function and its status.
 */

let ready: boolean | null = null;

function init(): boolean {
  if (ready !== null) return ready;
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return (ready = false);
  const host = (process.env.URL || "").replace(/^https?:\/\//, "");
  Sentry.init({
    dsn,
    environment: host === "battutahuna.com" || host === "www.battutahuna.com" ? "production" : "staging",
    sendDefaultPii: false,
    // Errors only: no performance tracing, and none of the automatic request instrumentation.
    defaultIntegrations: false,
    skipOpenTelemetrySetup: true,
  });
  return (ready = true);
}

/** Reports an error a function caught and handled (it still answered, but something broke). */
export async function reportServerError(fn: string, err: unknown, extra: Record<string, unknown> = {}): Promise<void> {
  if (!init()) return;
  Sentry.withScope((scope) => {
    scope.setTag("function", fn);
    scope.setExtras(extra);
    if (err instanceof Error) Sentry.captureException(err);
    else Sentry.captureMessage(String(err), "error");
  });
  await Sentry.flush(2000).catch(() => false);
}

/** Wraps a function's handler: a thrown error or a 5xx answer is reported, then passed on as before. */
export function withErrorReporting<E, R>(fn: string, handler: (event: E) => Promise<R>): (event: E) => Promise<R> {
  return async (event: E) => {
    try {
      const result = await handler(event);
      const status = (result as { statusCode?: unknown } | undefined)?.statusCode;
      if (typeof status === "number" && status >= 500) {
        let detail = "";
        try {
          detail = String(JSON.parse(String((result as { body?: unknown }).body ?? "")).error ?? "");
        } catch {
          // Not JSON: no detail.
        }
        await reportServerError(fn, `${fn} answered ${status}${detail ? `: ${detail}` : ""}`, { status });
      }
      return result;
    } catch (err) {
      await reportServerError(fn, err);
      throw err;
    }
  };
}
