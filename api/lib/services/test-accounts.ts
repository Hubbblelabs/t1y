import type { Prisma } from "@/generated/prisma/client";

/**
 * Participant codes that belong to internal test accounts.
 *
 * These accounts stay in the database (they are used to exercise the app) but
 * must never be counted in analytics, cohort breakdowns or study figures —
 * otherwise test activity is indistinguishable from real participants' data.
 */
export const TEST_PARTICIPANT_CODES: readonly string[] = ["P0017"];

/**
 * Prisma `User` filter that drops test accounts.
 *
 * Written as a negation so users with no profile row are still matched —
 * only users whose profile carries a test participant code are removed.
 */
export const excludeTestAccounts: Prisma.UserWhereInput = {
  NOT: { profile: { is: { participantCode: { in: [...TEST_PARTICIPANT_CODES] } } } },
};
