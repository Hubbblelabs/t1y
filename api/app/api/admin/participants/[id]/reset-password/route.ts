import { defineRoute } from "@/lib/api/handler";
import { RateLimits } from "@/lib/api/rate-limit";
import { ok } from "@/lib/api/response";
import { AuditAction, actorFromPrincipal, recordAudit } from "@/lib/audit/audit";
import { assertCanEditParticipant, assertCanViewParticipant } from "@/lib/permissions/policies";
import { Capability } from "@/lib/permissions/roles";
import { resetParticipantPassword } from "@/lib/services/participants";
import { idParamSchema } from "@/lib/validation/common";

/**
 * Issues a temporary password for a family that forgot theirs (see
 * `POST /api/password-help` for how they ask). The new password applies to the
 * whole household and appears in this response exactly once — it is never
 * written to the audit log or anywhere else in plaintext. The family must
 * choose their own password the next time they sign in.
 */
export const POST = defineRoute({
  capability: Capability.PARTICIPANTS_EDIT,
  rateLimit: RateLimits.adminWrite,
  params: idParamSchema,
  handler: async ({ principal, params, audit }) => {
    assertCanEditParticipant(principal);
    await assertCanViewParticipant(principal, params.id);

    const result = await resetParticipantPassword(params.id);

    await recordAudit(
      actorFromPrincipal(principal),
      {
        action: AuditAction.PARTICIPANT_PASSWORD_RESET,
        resourceType: "participant",
        resourceId: params.id,
        participantId: params.id,
        description: `Issued a temporary password (${result.accountsUpdated} account${result.accountsUpdated === 1 ? "" : "s"} in the household)`,
      },
      audit,
    );

    return ok({ tempPassword: result.tempPassword, accountsUpdated: result.accountsUpdated });
  },
});
