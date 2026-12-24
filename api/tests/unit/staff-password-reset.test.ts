import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const m = {
    user: { findFirst: vi.fn(), update: vi.fn() },
    account: { updateMany: vi.fn(), create: vi.fn() },
    session: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
  };
  return m;
});

vi.mock("@/lib/db/prisma", () => ({ prisma: db }));

import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { passwordProblem } from "@/lib/auth/password-rule";
import { generateTempPassword } from "@/lib/auth/temp-password";
import { resetStaffPassword } from "@/lib/services/admins";

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  db.account.updateMany.mockResolvedValue({ count: 1 });
  db.user.findFirst.mockResolvedValue({ email: "colleague@example.test", status: "ACTIVE" });
});

describe("an administrator resetting a colleague's password", () => {
  it("issues a temporary password that must be replaced, and signs them out", async () => {
    const { tempPassword } = await resetStaffPassword("me", "colleague");

    expect(passwordProblem(tempPassword)).toBeNull();
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: "colleague" },
      data: { mustChangePassword: true, emailVerified: true },
    });
    expect(db.session.deleteMany).toHaveBeenCalledWith({ where: { userId: "colleague" } });
    // The stored value is a hash, never the password itself.
    expect(db.account.updateMany.mock.calls[0]![0].data.password).not.toContain(tempPassword);
  });

  it("is not a way to change your own password", async () => {
    await expect(resetStaffPassword("me", "me")).rejects.toBeInstanceOf(ValidationError);
    expect(db.account.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a family account or an unknown one", async () => {
    db.user.findFirst.mockResolvedValue(null);

    await expect(resetStaffPassword("me", "a-child")).rejects.toBeInstanceOf(NotFoundError);
    expect(db.account.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a deactivated colleague", async () => {
    db.user.findFirst.mockResolvedValue({ email: "gone@example.test", status: "INACTIVE" });

    await expect(resetStaffPassword("me", "gone")).rejects.toBeInstanceOf(ConflictError);
    expect(db.account.updateMany).not.toHaveBeenCalled();
  });
});

describe("temporary passwords", () => {
  it("always meet the password rule", () => {
    for (let i = 0; i < 500; i++) expect(passwordProblem(generateTempPassword())).toBeNull();
  });
});
