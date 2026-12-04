import { describe, expect, it } from "vitest";

import { classifyError, isDatabaseDown } from "@/lib/observability/classify";

describe("database-down detection", () => {
  it.each(["P1001", "P1002", "P1008", "P1017", "P2024"])("Prisma %s means the DB is unavailable", (code) => {
    expect(isDatabaseDown(Object.assign(new Error("x"), { code }))).toBe(true);
  });

  it.each(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "57P01"])("driver code %s means the DB is unavailable", (code) => {
    expect(isDatabaseDown(Object.assign(new Error("x"), { code }))).toBe(true);
  });

  it("recognises the pg pool and Prisma initialisation messages", () => {
    expect(isDatabaseDown(new Error("timeout exceeded when trying to connect"))).toBe(true);
    expect(isDatabaseDown(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(isDatabaseDown(new Error("Can't reach database server at `host:5432`"))).toBe(true);
    const init = new Error("nope");
    init.name = "PrismaClientInitializationError";
    expect(isDatabaseDown(init)).toBe(true);
  });

  it("finds the cause when the driver error is wrapped", () => {
    const wrapped = new Error("Invalid `prisma.user.findMany()` invocation", {
      cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }),
    });
    expect(isDatabaseDown(wrapped)).toBe(true);
  });

  it("does not mistake an ordinary bug or a bad query for an outage", () => {
    expect(isDatabaseDown(new TypeError("undefined is not a function"))).toBe(false);
    expect(isDatabaseDown(Object.assign(new Error("Unique constraint"), { code: "P2002" }))).toBe(false);
    expect(isDatabaseDown(null)).toBe(false);
    expect(isDatabaseDown("string")).toBe(false);
  });
});

describe("priority triage", () => {
  it("a database outage is P0 db_down", () => {
    expect(classifyError(Object.assign(new Error("x"), { code: "P1001" }))).toEqual({
      priority: "P0",
      category: "db_down",
    });
  });

  it("an unhandled exception is P0 internal_error", () => {
    expect(classifyError(new Error("boom"))).toEqual({ priority: "P0", category: "internal_error" });
  });

  it("a deliberate 5xx is P0 internal_error", () => {
    expect(classifyError(new Error("x"), 503)).toEqual({ priority: "P0", category: "internal_error" });
  });

  it("an intentional 4xx is P1 user_error", () => {
    for (const status of [400, 401, 403, 404, 409, 429]) {
      expect(classifyError(new Error("x"), status)).toEqual({ priority: "P1", category: "user_error" });
    }
  });

  it("an outage outranks the status code", () => {
    expect(classifyError(Object.assign(new Error("x"), { code: "P1017" }), 400).category).toBe("db_down");
  });
});
