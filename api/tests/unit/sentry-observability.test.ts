import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));
vi.mock("@sentry/nextjs", () => sentry);

import { captureException, captureMessage, resetThrottle } from "@/lib/observability/sentry";
import {
  DATA_COLLECTION,
  baseSentryOptions,
  isSentryEnabled,
  resolveDsn,
  triageEvent,
} from "@/lib/observability/sentry-options";

beforeEach(() => vi.clearAllMocks());

describe("sentry privacy settings", () => {
  it("collects no cookies, headers, bodies, query strings, identity or DB data", () => {
    // Loosening any of these sends children's health data to a third party —
    // change them only as a deliberate privacy decision.
    expect(DATA_COLLECTION).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ["user-agent"] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
    });
    expect(baseSentryOptions().sendDefaultPii).toBe(false);
    expect(baseSentryOptions().dataCollection).toBe(DATA_COLLECTION);
  });

  it("always has a DSN, so a deployment without env vars still reports", () => {
    expect(resolveDsn()).toMatch(/^https:\/\/[0-9a-f]+@.+\.ingest\..*sentry\.io\/\d+$/);
  });

  it("is switched off under the test runner so tests never report", () => {
    expect(process.env.NODE_ENV).toBe("test");
    expect(isSentryEnabled()).toBe(false);
    expect(baseSentryOptions().enabled).toBe(false);
  });
});

describe("untriaged events (Next.js's own error reports, browser errors)", () => {
  it("are tagged P0 internal_error so the P0 alert cannot miss them", () => {
    const event = triageEvent({ type: undefined } as never, { originalException: new Error("boom") });
    expect(event.tags).toMatchObject({ priority: "P0", category: "internal_error" });
  });

  it("recognise a database outage and group it with the others", () => {
    const down = Object.assign(new Error("x"), { code: "P1001" });
    const event = triageEvent({} as never, { originalException: down });
    expect(event.tags).toMatchObject({ priority: "P0", category: "db_down" });
    expect(event.level).toBe("fatal");
    expect(event.fingerprint).toEqual(["db_down"]);
  });

  it("leave events that were already triaged alone", () => {
    const tags = { priority: "P1", category: "user_error" };
    const event = triageEvent({ tags } as never, { originalException: new Error("x") });
    expect(event.tags).toEqual(tags);
  });

  it("get the issue title prefixed with the service they happened in", () => {
    const event = {
      transaction: "GET /api/progress",
      exception: { values: [{ type: "Error", value: "Cannot read properties of undefined" }] },
    };
    triageEvent(event as never, { originalException: new Error("x") });
    expect(event.exception.values[0]!.value).toBe("[progress] Cannot read properties of undefined");
  });

  it("do not get prefixed twice", () => {
    const event = { exception: { values: [{ type: "Error", value: "[auth] bad" }] } };
    triageEvent(event as never);
    expect(event.exception.values[0]!.value).toBe("[auth] bad");
  });

  it("are wired into the SDK options", () => {
    expect(baseSentryOptions().beforeSend).toBe(triageEvent);
  });
});

describe("captureException wrapper", () => {
  beforeEach(() => {
    resetThrottle();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("tags an unhandled error P0 internal_error with request id, route, method and who it happened to (id + email)", () => {
    const error = new Error("boom");
    captureException(error, {
      requestId: "req-1",
      path: "/api/x",
      method: "POST",
      userId: "user-1",
      userEmail: "parent@example.com",
    });

    expect(sentry.captureException).toHaveBeenCalledWith(error, {
      level: "error",
      tags: {
        priority: "P0",
        category: "internal_error",
        request_id: "req-1",
        route: "/api/x",
        service: "x",
        method: "POST",
      },
      fingerprint: undefined,
      user: { id: "user-1", email: "parent@example.com" },
    });
  });

  it("reports a database outage as one fatal P0 issue", () => {
    const error = Object.assign(new Error("Can't reach database server"), { code: "P1001" });
    captureException(error, { path: "/api/a" });

    const [, options] = sentry.captureException.mock.calls[0]!;
    expect(options.level).toBe("fatal");
    expect(options.tags).toMatchObject({ priority: "P0", category: "db_down" });
    expect(options.fingerprint).toEqual(["db_down"]);
  });

  it("holds back repeats during an outage so the error quota survives, then resumes", () => {
    const down = () => Object.assign(new Error("x"), { code: "P1001" });
    captureException(down(), { path: "/api/a" });
    captureException(down(), { path: "/api/b" }); // different route, same outage
    captureException(down(), { path: "/api/a" });
    expect(sentry.captureException).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(61_000);
    captureException(down(), { path: "/api/a" });
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
  });

  it("throttles repeats of the same bug per route but never hides a different route", () => {
    captureException(new Error("a"), { path: "/api/a" });
    captureException(new Error("a"), { path: "/api/a" });
    captureException(new Error("b"), { path: "/api/b" });
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
  });

  it("always sends a first P0 and sends no user when anonymous", () => {
    delete process.env.SENTRY_DSN;
    captureException(new Error("anon"), { path: "/api/y" });

    const [, options] = sentry.captureException.mock.calls[0]!;
    expect(options.user).toBeUndefined();
    expect(options.tags.route).toBe("/api/y");
  });

  it("forwards messages with tags", () => {
    captureMessage("hello", { area: "cron" });
    expect(sentry.captureMessage).toHaveBeenCalledWith("hello", { tags: { area: "cron" } });
  });
});
