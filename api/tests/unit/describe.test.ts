import { describe, expect, it } from "vitest";

import { normalizeRoute, oneLine, serviceFromPath, summarizeRequest } from "@/lib/observability/describe";

describe("service names", () => {
  it("is the first path segment after /api", () => {
    expect(serviceFromPath("/api/quizzes")).toBe("quizzes");
    expect(serviceFromPath("/api/quizzes/cmuj9cic6000m04l5bqb8l61r")).toBe("quizzes");
    expect(serviceFromPath("/api/auth/sign-in/email")).toBe("auth");
    expect(serviceFromPath("/api/signup-questions")).toBe("signup-questions");
  });

  it("names the section for the admin API", () => {
    expect(serviceFromPath("/api/admin/participants/cmuj9cic6000m04l5bqb8l61r/health")).toBe("admin/participants");
    expect(serviceFromPath("/api/admin/analytics")).toBe("admin/analytics");
  });

  it("falls back for anything else", () => {
    expect(serviceFromPath("/")).toBe("app");
    expect(serviceFromPath("/api")).toBe("app");
  });
});

describe("route normalisation", () => {
  it("collapses ids so one endpoint is one route", () => {
    expect(normalizeRoute("/api/reminders/42")).toBe("/api/reminders/:id");
    expect(normalizeRoute("/api/admin/participants/cmuj9cic6000m04l5bqb8l61r")).toBe("/api/admin/participants/:id");
    expect(normalizeRoute("/api/users/me")).toBe("/api/users/me");
  });
});

describe("summaries read as [where] what happened: exact message", () => {
  it("ok", () => {
    expect(summarizeRequest({ method: "POST", path: "/api/progress", status: 200, outcome: { kind: "ok" }, durationMs: 45 })).toBe(
      "[progress] POST /api/progress → 200 (45ms)",
    );
  });
  it("user error carries the message the user saw", () => {
    expect(
      summarizeRequest({ method: "POST", path: "/api/auth/sign-in/email", status: 401, outcome: { kind: "user_error", message: "Invalid email or password" } }),
    ).toBe("[auth] POST /api/auth/sign-in/email → 401: Invalid email or password");
  });
  it("server error carries the exact exception message", () => {
    expect(
      summarizeRequest({ method: "POST", path: "/api/progress", status: 500, outcome: { kind: "server_error", message: "Cannot read properties of undefined (reading 'id')" } }),
    ).toBe("[progress] POST /api/progress → 500: Cannot read properties of undefined (reading 'id')");
  });
  it("database down says so, with the route normalised", () => {
    expect(
      summarizeRequest({ method: "GET", path: "/api/quizzes/cmuj9cic6000m04l5bqb8l61r", status: 500, outcome: { kind: "db_down", message: "Can't reach database server" } }),
    ).toBe("[quizzes] DATABASE DOWN GET /api/quizzes/:id → 500: Can't reach database server");
  });
  it("only the first line of a long multi-line message, capped", () => {
    expect(oneLine("first line\n  second line")).toBe("first line");
    expect(oneLine("x".repeat(400))!.length).toBe(300);
    expect(oneLine(undefined)).toBeUndefined();
  });
});
