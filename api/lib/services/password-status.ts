import "server-only";

import { AuditAction } from "@/lib/audit/audit";
import { prisma } from "@/lib/db/prisma";

/**
 * Where an account stands on its password — the answer the mobile app asks for
 * (it is part of `GET /api/users/me`) instead of trusting anything stored on
 * the phone.
 *
 *  - `mustChange` is the server's flag: set when a coordinator issues a
 *    temporary password (reset, activation or bulk import), and cleared only
 *    when the family has chosen their own.
 *  - `lastChangedBy` says who set the current password: `ADMIN` for a
 *    temporary one issued by the team, `USER` once the family chose their own.
 *    It comes from the audit log, so it needs no extra column.
 */
export interface PasswordStatus {
  mustChange: boolean;
  lastChangedBy: "ADMIN" | "USER" | null;
  lastChangedAt: Date | null;
}

const ADMIN_ACTIONS: string[] = [AuditAction.PARTICIPANT_PASSWORD_RESET, AuditAction.PARTICIPANT_ACTIVATED];

export async function getPasswordStatus(userId: string): Promise<PasswordStatus> {
  const [user, last] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { mustChangePassword: true } }),
    prisma.auditLog.findFirst({
      where: {
        participantId: userId,
        action: { in: [...ADMIN_ACTIONS, AuditAction.PASSWORD_CHANGED] },
      },
      orderBy: { createdAt: "desc" },
      select: { action: true, createdAt: true },
    }),
  ]);

  return {
    mustChange: user?.mustChangePassword ?? false,
    lastChangedBy: last ? (ADMIN_ACTIONS.includes(last.action) ? "ADMIN" : "USER") : null,
    lastChangedAt: last?.createdAt ?? null,
  };
}
