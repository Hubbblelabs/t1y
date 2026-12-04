import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Principal } from "@/lib/auth/session";

const mocks = vi.hoisted(() => ({
  userFindMany: vi.fn(),
  userCount: vi.fn(),
  userGroupBy: vi.fn(),
  profileGroupBy: vi.fn(),
  studyParticipantFindMany: vi.fn(),
  studyParticipantGroupBy: vi.fn(),
  researchStudyFindUnique: vi.fn(),
}));

vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    user: {
      findMany: mocks.userFindMany,
      count: mocks.userCount,
      groupBy: mocks.userGroupBy,
    },
    profile: { groupBy: mocks.profileGroupBy },
    studyParticipant: {
      findMany: mocks.studyParticipantFindMany,
      groupBy: mocks.studyParticipantGroupBy,
    },
    researchStudy: { findUnique: mocks.researchStudyFindUnique },
  },
}));

import { getCohortBreakdown, visibleParticipantIds } from "@/lib/services/analytics";
import { getStudyAnalytics } from "@/lib/services/research";
import { TEST_PARTICIPANT_CODES, excludeTestAccounts } from "@/lib/services/test-accounts";

const admin = { userId: "admin-1", role: "ADMIN" } as unknown as Principal;

/** The exact filter that must be present wherever participants are counted. */
const TEST_ACCOUNT_FILTER = {
  NOT: { profile: { is: { participantCode: { in: ["P0017"] } } } },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userFindMany.mockResolvedValue([]);
  mocks.userGroupBy.mockResolvedValue([]);
  mocks.profileGroupBy.mockResolvedValue([]);
  mocks.studyParticipantFindMany.mockResolvedValue([]);
  mocks.studyParticipantGroupBy.mockResolvedValue([]);
  mocks.researchStudyFindUnique.mockResolvedValue({ targetEnrollment: null });
});

describe("test accounts", () => {
  it("treats participant P0017 as a test account", () => {
    expect(TEST_PARTICIPANT_CODES).toContain("P0017");
    expect(excludeTestAccounts).toEqual(TEST_ACCOUNT_FILTER);
  });
});

describe("analytics excludes test account P0017", () => {
  it("never includes it in the participant set behind the dashboard, even for admins", async () => {
    mocks.userFindMany.mockResolvedValue([{ id: "u1" }, { id: "u2" }]);

    const ids = await visibleParticipantIds(admin);

    // Unrestricted roles used to skip the query entirely ("everyone"); that
    // shortcut would sweep the test account back in, so the query must run.
    expect(mocks.userFindMany).toHaveBeenCalledTimes(1);
    const where = mocks.userFindMany.mock.calls[0]![0].where;
    expect(where).toMatchObject({ ...TEST_ACCOUNT_FILTER, role: "PATIENT", deletedAt: null });
    expect(ids).toEqual(["u1", "u2"]);
  });

  it("excludes it from the cohort breakdowns", async () => {
    await getCohortBreakdown(admin);

    const profileWheres = mocks.profileGroupBy.mock.calls.map((c) => c[0].where);
    expect(profileWheres).toHaveLength(2);
    for (const where of profileWheres) {
      expect(where.user).toMatchObject(TEST_ACCOUNT_FILTER);
    }
    expect(mocks.userGroupBy.mock.calls[0]![0].where).toMatchObject(TEST_ACCOUNT_FILTER);
  });

  it("excludes it from study enrolment, completeness and adherence figures", async () => {
    await getStudyAnalytics({
      studyId: "study-1",
      from: new Date("2026-01-01"),
      to: new Date("2026-02-01"),
    });

    expect(mocks.studyParticipantFindMany.mock.calls[0]![0].where.user).toEqual(
      TEST_ACCOUNT_FILTER,
    );
    expect(mocks.studyParticipantGroupBy.mock.calls[0]![0].where.user).toEqual(
      TEST_ACCOUNT_FILTER,
    );
  });
});
