import { describe, expect, it, vi } from "vitest";

// Better Auth skips its origin check under test, and that check is what is
// being tested here.
vi.hoisted(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("TEST", "");
});

import { auth } from "@/lib/auth/auth";

function signInFrom(origin: string) {
  return auth.handler(
    new Request("https://admin.example.test/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      // Not an email address, so it is turned away before any database lookup.
      body: JSON.stringify({ email: "not-an-email", password: "x" }),
    }),
  );
}

describe("which web addresses may sign in", () => {
  it("accepts the address the site is served from, listed or not", async () => {
    const response = await signInFrom("https://admin.example.test");

    expect(await response.json()).toMatchObject({ code: "INVALID_EMAIL" });
  });

  it("still refuses another website", async () => {
    const response = await signInFrom("https://elsewhere.example.test");

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "INVALID_ORIGIN" });
  });
});
