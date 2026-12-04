/**
 * Human-readable descriptions of API calls for Sentry, so a log or issue says
 * *what happened, to which endpoint, in which service* instead of an event
 * code like "api.unhandled".
 *
 * Pure and dependency-free so it can be unit-tested and used in any runtime.
 */

const ID_SEGMENT = /^(\d+|[0-9a-fA-F-]{20,}|c[a-z0-9]{20,})$/;

/** `/api/quizzes/cmuj9cic6000m04l5bqb8l61r` → `/api/quizzes/:id` */
export function normalizeRoute(path: string): string {
  return path
    .split("/")
    .map((segment) => (ID_SEGMENT.test(segment) ? ":id" : segment))
    .join("/");
}

/**
 * The backend service an endpoint belongs to: the first path segment after
 * `/api` (`/api/quizzes/…` → `quizzes`), or `admin/<section>` for the admin
 * API (`/api/admin/participants/…` → `admin/participants`).
 */
export function serviceFromPath(path: string): string {
  const parts = normalizeRoute(path)
    .split("/")
    .filter((segment) => segment && segment !== ":id");
  if (parts[0] === "api") parts.shift();
  if (parts.length === 0) return "app";
  if (parts[0] === "admin" && parts[1]) return `admin/${parts[1]}`;
  return parts[0]!;
}

export type Outcome =
  | { kind: "ok" }
  | { kind: "user_error"; message?: string }
  | { kind: "server_error"; message?: string }
  | { kind: "db_down"; message?: string };

/** First line only, trimmed and capped, so one log line stays one line. */
export function oneLine(message: string | undefined, max = 300): string | undefined {
  const line = message?.split("\n").map((l) => l.trim()).find(Boolean);
  if (!line) return undefined;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * The one-line message shown in Sentry for an API call:
 *
 *   [service] METHOD /route → status: exact error message
 *
 *   [progress] POST /api/progress → 200 (45ms)
 *   [auth] POST /api/auth/sign-in/email → 401: Invalid email or password
 *   [progress] POST /api/progress → 500: Cannot read properties of undefined
 *   [signup-questions] DATABASE DOWN GET /api/signup-questions → 500: Can't reach database server
 */
export function summarizeRequest(input: {
  method: string;
  path: string;
  status: number;
  outcome: Outcome;
  durationMs?: number;
}): string {
  const service = serviceFromPath(input.path);
  const call = `${input.method} ${normalizeRoute(input.path)} → ${input.status}`;
  const { outcome } = input;

  if (outcome.kind === "ok") {
    const took = input.durationMs !== undefined ? ` (${input.durationMs}ms)` : "";
    return `[${service}] ${call}${took}`;
  }

  const message = oneLine(outcome.message);
  const label = outcome.kind === "db_down" ? "DATABASE DOWN " : "";
  return `[${service}] ${label}${call}${message ? `: ${message}` : ""}`;
}
