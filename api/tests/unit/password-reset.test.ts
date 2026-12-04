import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const m = {
    supportThread: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    auditLog: { create: vi.fn(), findFirst: vi.fn() },
    user: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    account: { updateMany: vi.fn(), create: vi.fn(), findFirst: vi.fn() },
    session: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
  };
  m.$transaction.mockImplementation(async (fn: (tx: typeof m) => unknown) => fn(m));
  return m;
});
const households = vi.hoisted(() => ({ resolveHousehold: vi.fn() }));

vi.mock("@/lib/db/prisma", () => ({ prisma: db }));
vi.mock("@/lib/services/households", () => households);

import { ConflictError, NotFoundError } from "@/lib/api/errors";
import { resetParticipantPassword } from "@/lib/services/participants";
import { PASSWORD_RESET_SUBJECT, requestPasswordHelp } from "@/lib/services/password-help";

const child = (userId: string, status = "ACTIVE") => ({ userId, status });

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  db.supportThread.findFirst.mockResolvedValue(null);
  db.account.updateMany.mockResolvedValue({ count: 1 });
});

describe("asking for a password reset (public)", () => {
  it("does nothing, and says nothing, for an identifier nobody owns", async () => {
    households.resolveHousehold.mockRejectedValue(new NotFoundError("Account"));
    await expect(requestPasswordHelp("nobody@example.com")).resolves.toBeUndefined();
    expect(db.supportThread.create).not.toHaveBeenCalled();
  });

  it("files a support request against an active child of the household", async () => {
    households.resolveHousehold.mockResolvedValue({
      children: [child("pending-kid", "PENDING"), child("active-kid")],
    });
    await requestPasswordHelp("parent@example.com");

    expect(db.supportThread.create).toHaveBeenCalledTimes(1);
    const data = db.supportThread.create.mock.calls[0]![0].data;
    expect(data.userId).toBe("active-kid");
    expect(data.subject).toBe(PASSWORD_RESET_SUBJECT);
    expect(data.status).toBe("AWAITING_REPLY");
  });

  it("does not pile up duplicates — an open request is just bumped to the top", async () => {
    households.resolveHousehold.mockResolvedValue({ children: [child("kid")] });
    db.supportThread.findFirst.mockResolvedValue({ id: "thread-1" });

    await requestPasswordHelp("parent@example.com");

    expect(db.supportThread.create).not.toHaveBeenCalled();
    expect(db.supportThread.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "thread-1" }, data: expect.objectContaining({ status: "AWAITING_REPLY" }) }),
    );
  });
});

describe("issuing a temporary password (admin)", () => {
  const active = { id: "kid-1", role: "PATIENT", status: "ACTIVE", deletedAt: null, householdId: "hh-1" };

  it("refuses a participant who is not active, or does not exist", async () => {
    db.user.findUnique.mockResolvedValue({ ...active, status: "INACTIVE" });
    await expect(resetParticipantPassword("kid-1")).rejects.toBeInstanceOf(ConflictError);

    db.user.findUnique.mockResolvedValue(null);
    await expect(resetParticipantPassword("kid-1")).rejects.toBeInstanceOf(NotFoundError);
    expect(db.account.updateMany).not.toHaveBeenCalled();
  });

  it("changes the password for every child in the household, forces a change, ends sessions and closes the request", async () => {
    db.user.findUnique.mockResolvedValue(active);
    db.user.findMany.mockResolvedValue([{ id: "kid-1" }, { id: "kid-2" }]);

    const result = await resetParticipantPassword("kid-1");

    expect(result.accountsUpdated).toBe(2);
    expect(result.tempPassword).toHaveLength(14);

    // Both siblings' credentials get the same new hash — never the plaintext.
    const writes = db.account.updateMany.mock.calls.map((c) => c[0]);
    expect(writes.map((w) => w.where.userId)).toEqual(["kid-1", "kid-2"]);
    expect(new Set(writes.map((w) => w.data.password)).size).toBe(1);
    expect(writes[0]!.data.password).not.toBe(result.tempPassword);

    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["kid-1", "kid-2"] } },
      data: { mustChangePassword: true, emailVerified: true },
    });
    expect(db.session.deleteMany).toHaveBeenCalledWith({ where: { userId: { in: ["kid-1", "kid-2"] } } });
    expect(db.supportThread.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "CLOSED" } }),
    );
  });

  it("creates the credential for a child who has none yet", async () => {
    db.user.findUnique.mockResolvedValue({ ...active, householdId: null });
    db.account.updateMany.mockResolvedValue({ count: 0 });

    await resetParticipantPassword("kid-1");

    expect(db.account.create).toHaveBeenCalledTimes(1);
    expect(db.account.create.mock.calls[0]![0].data).toMatchObject({ userId: "kid-1", providerId: "credential" });
  });
});

describe("finishing a password change (syncHouseholdPassword)", () => {
  // Imported for real (not the mocked module): this one is the function under test.
  const loadReal = async () => {
    vi.doUnmock("@/lib/services/households");
    vi.resetModules();
    return import("@/lib/services/households");
  };

  const older = new Date("2026-12-04T10:00:00Z");
  const newer = new Date("2026-12-04T11:00:00Z");

  it("copies the new password to every sibling and clears the must-change flag", async () => {
    const { syncHouseholdPassword } = await loadReal();
    db.user.findUnique.mockResolvedValue({
      id: "kid-1", role: "PATIENT", householdId: "hh-1", mustChangePassword: true, updatedAt: older,
    });
    db.account.findFirst.mockResolvedValue({ password: "NEW-HASH", updatedAt: newer }); // changed after the reset
    db.user.findMany.mockResolvedValue([{ id: "kid-2" }]);

    expect(await syncHouseholdPassword("kid-1")).toBe(2);
    expect(db.account.updateMany).toHaveBeenCalledWith({
      where: { userId: "kid-2", providerId: "credential" },
      data: { password: "NEW-HASH" },
    });
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["kid-1", "kid-2"] } },
      data: { mustChangePassword: false },
    });
    // ...and it is recorded that the family (not an admin) chose it.
    expect(db.auditLog.create.mock.calls[0]![0].data).toMatchObject({
      actorId: "kid-1",
      action: "auth.password_changed",
      participantId: "kid-1",
    });
  });

  it("refuses to clear the flag if the password has not actually been changed", async () => {
    const { syncHouseholdPassword } = await loadReal();
    db.user.findUnique.mockResolvedValue({
      id: "kid-1", role: "PATIENT", householdId: "hh-1", mustChangePassword: true, updatedAt: newer,
    });
    db.account.findFirst.mockResolvedValue({ password: "TEMP-HASH", updatedAt: older }); // still the temp one

    await expect(syncHouseholdPassword("kid-1")).rejects.toMatchObject({ status: 409 });
    expect(db.user.updateMany).not.toHaveBeenCalled();
    expect(db.account.updateMany).not.toHaveBeenCalled();
  });

  it("does not believe a credential written seconds after the user row (account creation, not a real change)", async () => {
    const { syncHouseholdPassword } = await loadReal();
    db.user.findUnique.mockResolvedValue({
      id: "kid-1", role: "PATIENT", householdId: "hh-1", mustChangePassword: true, updatedAt: older,
    });
    // e.g. a bulk-imported family: user row, then credential row 1s later.
    db.account.findFirst.mockResolvedValue({ password: "TEMP-HASH", updatedAt: new Date(older.getTime() + 1000) });

    await expect(syncHouseholdPassword("kid-1")).rejects.toMatchObject({ status: 409 });
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it("does nothing for a non-participant or an account with no password", async () => {
    const { syncHouseholdPassword } = await loadReal();
    db.user.findUnique.mockResolvedValue({ id: "a", role: "ADMIN", householdId: null, mustChangePassword: false, updatedAt: older });
    expect(await syncHouseholdPassword("a")).toBe(0);

    db.user.findUnique.mockResolvedValue({ id: "b", role: "PATIENT", householdId: null, mustChangePassword: false, updatedAt: older });
    db.account.findFirst.mockResolvedValue(null);
    expect(await syncHouseholdPassword("b")).toBe(0);
  });
});

describe("password status (what the app asks)", () => {
  const at = (h: number) => new Date(`2026-12-04T${String(h).padStart(2, "0")}:00:00Z`);
  const load = async () => {
    vi.resetModules();
    return import("@/lib/services/password-status");
  };

  it("says ADMIN while a temporary password is in force", async () => {
    const { getPasswordStatus } = await load();
    db.user.findUnique.mockResolvedValue({ mustChangePassword: true });
    db.auditLog.findFirst.mockResolvedValue({ action: "participant.password_reset", createdAt: at(10) });

    expect(await getPasswordStatus("kid-1")).toEqual({ mustChange: true, lastChangedBy: "ADMIN", lastChangedAt: at(10) });
  });

  it("says USER once the family has chosen their own", async () => {
    const { getPasswordStatus } = await load();
    db.user.findUnique.mockResolvedValue({ mustChangePassword: false });
    db.auditLog.findFirst.mockResolvedValue({ action: "auth.password_changed", createdAt: at(11) });

    expect(await getPasswordStatus("kid-1")).toEqual({ mustChange: false, lastChangedBy: "USER", lastChangedAt: at(11) });
  });

  it("has no history for an account that never had a reset", async () => {
    const { getPasswordStatus } = await load();
    db.user.findUnique.mockResolvedValue({ mustChangePassword: false });
    db.auditLog.findFirst.mockResolvedValue(null);

    expect(await getPasswordStatus("kid-1")).toEqual({ mustChange: false, lastChangedBy: null, lastChangedAt: null });
  });
});
