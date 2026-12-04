import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const m = {
    supportThread: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    user: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    account: { updateMany: vi.fn(), create: vi.fn() },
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
