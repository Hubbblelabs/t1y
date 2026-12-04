import type { ErrorEvent, EventHint } from "@sentry/nextjs";

import { classifyError } from "@/lib/observability/classify";
import { normalizeRoute, serviceFromPath } from "@/lib/observability/describe";

/**
 * Sentry options shared by the browser, Node.js and Edge runtimes.
 *
 * This module is imported from `instrumentation-client.ts`,
 * `sentry.server.config.ts` and `sentry.edge.config.ts`, so it must stay free
 * of Node-only code and of `server-only`.
 *
 * Privacy: this is a children's health study. Everything that could carry
 * participant data — cookies, headers (except User-Agent), request/response bodies, query strings,
 * user identity, DB parameters — is switched off, so an event says *what broke
 * and where* and nothing more. Correlate with a user report through the
 * `request_id` tag (also returned to clients in `X-Request-Id`).
 */

/**
 * Project DSN for `t1dpe-api`. A DSN only lets a client *send* events; it is
 * not a secret, which is why it is safe to ship in the browser bundle.
 * Override per deployment with `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN`.
 */
const DEFAULT_DSN =
  "https://e4515dfd384a3f1d26de7c96ac3810df@o4512544073449472.ingest.us.sentry.io/4512544098549760";

/**
 * Written as direct `process.env.X` reads (never `process.env[name]`) because
 * Next.js only inlines `NEXT_PUBLIC_*` values into the browser bundle when the
 * property access is static.
 */
export function resolveDsn(): string {
  return (
    process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN || DEFAULT_DSN
  );
}

/**
 * There is one deployed environment, so everything running for real reports as
 * `production`; only a developer's machine (`next dev`) reports as
 * `development`, which keeps local noise out of the real issue list.
 */
export function resolveEnvironment(): string {
  return process.env.NODE_ENV === "development" ? "development" : "production";
}

function isDevelopment(): boolean {
  return process.env.NODE_ENV === "development";
}

/** Whether events are sent at all. Tests never report. */
export function isSentryEnabled(): boolean {
  return process.env.NODE_ENV !== "test" && resolveDsn().length > 0;
}

/**
 * `dataCollection` is deliberately restrictive — see the module comment.
 * Exported so a unit test can pin it: loosening it is a privacy decision, not
 * a refactor.
 */
export const DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  // Only the User-Agent, so Sentry can show which browser / OS / device the
  // person used. Cookies, Authorization and every other header stay out.
  httpHeaders: { request: { allow: ["user-agent"] }, response: false },
  httpBodies: [] as never[],
  urlQueryParams: false,
  databaseQueryData: false,
};

/** Errors that are browser noise rather than application bugs. */
export const IGNORED_ERRORS: Array<string | RegExp> = [
  "ResizeObserver loop limit exceeded",
  "ResizeObserver loop completed with undelivered notifications.",
  // Raised when a user navigates away mid-request.
  "AbortError",
  /^Non-Error promise rejection captured/,
];

/**
 * Safety net: gives every error event a `priority` and `category`.
 *
 * Errors we capture ourselves (the API route wrapper) are already triaged. But
 * Next.js reports some failures on its own — a route that throws outside the
 * wrapper, a server-component crash, an uncaught browser error — and those
 * would arrive untagged and slip past the `priority:P0` alert rule. Anything
 * reaching Sentry as an error without a triage is, by definition, an
 * unexpected failure: P0.
 */
export function triageEvent(event: ErrorEvent, hint?: EventHint): ErrorEvent {
  labelEvent(event);
  if (event.tags?.priority) return event;

  const { priority, category } = classifyError(hint?.originalException);
  const inBrowser = typeof window !== "undefined";

  event.tags = {
    ...event.tags,
    // In the browser, which page (screen) the person was on.
    ...(inBrowser ? { screen: normalizeRoute(window.location.pathname) } : {}),
    priority,
    category: inBrowser && category === "internal_error" ? "browser_error" : category,
  };
  if (category === "db_down") {
    event.level = "fatal";
    event.fingerprint = ["db_down"];
  }
  return event;
}

/**
 * Prefixes the issue title with where it happened — `[progress] <message>` for
 * an API endpoint, `[/admin/participants/:id] <message>` for an admin page —
 * so the Sentry issue list reads "where: what" instead of just the message.
 * Grouping is by stack trace, so changing the title does not split issues.
 */
export function labelEvent(event: ErrorEvent): void {
  const first = event.exception?.values?.[0];
  if (!first?.value || first.value.startsWith("[")) return;

  const route = event.tags?.route as string | undefined;
  const requestPath = event.request?.url ? safePath(event.request.url) : undefined;
  const inBrowser = typeof window !== "undefined";

  const where = inBrowser
    ? normalizeRoute(window.location.pathname)
    : serviceFromPath(route ?? requestPath ?? event.transaction?.split(" ").pop() ?? "");
  if (where) first.value = `[${where}] ${first.value}`;
}

function safePath(url: string): string | undefined {
  try {
    return new URL(url).pathname;
  } catch {
    return undefined;
  }
}

export function baseSentryOptions() {
  return {
    dsn: resolveDsn(),
    enabled: isSentryEnabled(),
    environment: resolveEnvironment(),

    // Structured logs (Sentry Logs) so "check Sentry" covers more than crashes.
    enableLogs: true,

    // Trace everything locally, a tenth in production — raise if volume allows.
    tracesSampleRate: isDevelopment() ? 1.0 : 0.1,

    // Never attach IPs, cookies or other default PII.
    sendDefaultPii: false,
    dataCollection: DATA_COLLECTION,

    ignoreErrors: IGNORED_ERRORS,
    beforeSend: triageEvent,
  };
}
