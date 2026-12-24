import { APIError } from "better-auth/api";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const changePassword = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/auth", () => ({ auth: { api: { changePassword } } }));
vi.mock("@/lib/auth/session", () => ({
  getPrincipalFromRequest: async () => ({
    userId: "staff-1",
    email: "staff@example.test",
    role: "ADMIN",
    emailVerified: true,
    capabilityRestriction: [],
  }),
}));
vi.mock("@/lib/api/rate-limit", () => ({
  RateLimits: { adminWrite: {}, read: {}, anonymous: {} },
  enforceRateLimit: async () => ({}),
  rateLimitHeaders: () => ({}),
}));
vi.mock("@/lib/db/prisma", () => ({ prisma: { user: { update: vi.fn() } } }));

import { POST } from "@/app/api/admin/account/password/route";

async function submit() {
  const response = await POST(
    new NextRequest("http://localhost:3000/api/admin/account/password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test" },
      body: JSON.stringify({ currentPassword: "current-1", newPassword: "lettersonly" }),
    }),
    { params: Promise.resolve({}) },
  );
  return { status: response.status, body: await response.json() };
}

// Braces matter: a function returned from beforeEach is run again as a clean-up.
beforeEach(() => {
  changePassword.mockReset();
});

describe("what a refused password change says", () => {
  it("blames the current password only when that is what was wrong", async () => {
    changePassword.mockRejectedValue(
      new APIError("BAD_REQUEST", { code: "INVALID_PASSWORD", message: "Invalid password" }),
    );

    const { status, body } = await submit();

    expect(status).toBe(400);
    expect(body.error.message).toBe("Your current password is not right.");
  });

  it("passes on the rule the new password broke", async () => {
    const rule = "Use at least 8 characters, with both letters and numbers.";
    changePassword.mockRejectedValue(new APIError("BAD_REQUEST", { message: rule }));

    const { status, body } = await submit();

    expect(status).toBe(400);
    expect(body.error.message).toBe(rule);
  });
});
