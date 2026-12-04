import * as Sentry from "@sentry/nextjs";

import { classifyError, type Classification } from "@/lib/observability/classify";
import { normalizeRoute, serviceFromPath } from "@/lib/observability/describe";

/**
 * Thin wrapper over Sentry so call sites stay one-liners, and so that we
 * control exactly what leaves the system.
 *
 * Health data, request bodies and credentials are never attached — only the
 * request id, route, a short reason and *who* it happened to (account id and
 * email — deliberately, so support can trace one person's problem). The request id is also returned to the
 * client in `X-Request-Id`, which is enough to correlate a user report with an
 * event without shipping the payload.
 *
 * Every captured exception is triaged (see `classify.ts`) and tagged with
 * `priority` and `category`, so in Sentry `priority:P0` is the list that needs
 * attention now.
 *
 * Sentry itself is initialised in `sentry.server.config.ts` (and its browser /
 * edge siblings). When it is disabled — tests, or a missing DSN — these calls
 * are no-ops, so no call site needs to guard them.
 */

export interface CaptureContext {
  requestId?: string;
  path?: string;
  method?: string;
  userId?: string;
  /** Lets support find a person's events from the email they give us. */
  userEmail?: string;
}

/**
 * Flood protection for the error quota.
 *
 * When the database goes down *every* request fails, and one event per request
 * would burn a month's error allowance in minutes — after which Sentry drops
 * data and the next real outage is invisible. So the first P0 of each kind is
 * always sent, and repeats of the same thing are held back for a short window.
 * Nothing is lost: every occurrence is still written as a structured log by
 * the request handler, which has its own quota.
 */
const THROTTLE_MS = { db_down: 60_000, default: 30_000 } as const;
const lastSent = new Map<string, number>();

/** @internal exported for tests */
export function resetThrottle(): void {
  lastSent.clear();
}

function shouldSend(classification: Classification, route: string | undefined): boolean {
  const key =
    classification.category === "db_down"
      ? "db_down" // one outage = one signal, whichever route noticed it
      : `${classification.category}:${route ?? "?"}`;
  const window =
    classification.category === "db_down" ? THROTTLE_MS.db_down : THROTTLE_MS.default;

  const now = Date.now();
  const previous = lastSent.get(key);
  if (previous !== undefined && now - previous < window) return false;

  lastSent.set(key, now);
  // Keep the map from growing without bound on a long-lived instance.
  if (lastSent.size > 500) lastSent.clear();
  return true;
}

export function captureException(
  error: unknown,
  context?: CaptureContext,
  httpStatus?: number,
): void {
  const classification = classifyError(error, httpStatus);
  if (!shouldSend(classification, context?.path)) return;

  Sentry.captureException(error, {
    level: classification.category === "db_down" ? "fatal" : "error",
    tags: {
      priority: classification.priority,
      category: classification.category,
      request_id: context?.requestId,
      route: context?.path ? normalizeRoute(context.path) : undefined,
      service: context?.path ? serviceFromPath(context.path) : undefined,
      method: context?.method,
    },
    // An outage is one issue, however many different queries tripped on it.
    fingerprint: classification.category === "db_down" ? ["db_down"] : undefined,
    // Who it happened to: account id and email, so "this user reports a
    // problem" can be searched directly in Sentry (`user.email:…`).
    user: context?.userId ? { id: context.userId, email: context.userEmail } : undefined,
  });
}

export function captureMessage(
  message: string,
  context?: Record<string, string | undefined>,
): void {
  Sentry.captureMessage(message, { tags: context });
}
