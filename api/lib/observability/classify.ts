/**
 * Triage for anything that goes wrong on the server.
 *
 * Priorities (searchable in Sentry as the `priority` tag / log attribute):
 *
 *   P0  The service is broken for people: an unhandled exception, a 5xx, or the
 *       database being unreachable. Always reported to Sentry as an issue.
 *   P1  A person hit an error the system raised on purpose — validation,
 *       permission, not-found, rate limit, expired session. Not a defect, so it
 *       is recorded as a structured log (own quota) rather than an issue.
 *
 * Pure and dependency-free so the rules can be unit-tested.
 */

export type Priority = "P0" | "P1";

export type ErrorCategory =
  /** The database cannot be reached or dropped the connection. */
  | "db_down"
  /** Unhandled exception or deliberate 5xx. */
  | "internal_error"
  /** Intentional 4xx the client can act on. */
  | "user_error";

export interface Classification {
  priority: Priority;
  category: ErrorCategory;
}

/** Prisma codes meaning "could not talk to the database" (not "bad query"). */
const DB_DOWN_PRISMA_CODES = new Set([
  "P1000", // authentication failed against the database server
  "P1001", // can't reach database server
  "P1002", // database server reached but timed out
  "P1008", // operations timed out
  "P1011", // TLS connection error
  "P1017", // server closed the connection
  "P2024", // timed out fetching a connection from the pool
]);

/** Node / pg error codes for a dead or refused connection. */
const DB_DOWN_SYSTEM_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
  "08000",
  "08001",
  "08003",
  "08006",
]);

const DB_DOWN_MESSAGE =
  /can't reach database server|connection terminated|terminating connection|server closed the connection|timeout exceeded when trying to connect|connection (refused|reset)|too many connections|Error querying the database|PrismaClientInitializationError/i;

function readProp(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/**
 * True when the error — or anything in its `cause` chain, since Prisma wraps
 * the driver error — says the database itself is unavailable.
 */
export function isDatabaseDown(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const code = readProp(current, "code");
    if (typeof code === "string") {
      if (DB_DOWN_PRISMA_CODES.has(code) || DB_DOWN_SYSTEM_CODES.has(code)) return true;
    }
    const name = readProp(current, "name");
    if (name === "PrismaClientInitializationError") return true;

    const message = readProp(current, "message");
    if (typeof message === "string" && DB_DOWN_MESSAGE.test(message)) return true;

    current = readProp(current, "cause");
  }
  return false;
}

/** Classifies an exception that reached a catch block. */
export function classifyError(error: unknown, httpStatus?: number): Classification {
  if (isDatabaseDown(error)) return { priority: "P0", category: "db_down" };

  if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500) {
    return { priority: "P1", category: "user_error" };
  }
  return { priority: "P0", category: "internal_error" };
}
