import { defineRoute } from "@/lib/api/handler";
import { RateLimits } from "@/lib/api/rate-limit";
import { ok } from "@/lib/api/response";
import { AuditAction, actorFromPrincipal, recordAudit } from "@/lib/audit/audit";
import { Capability } from "@/lib/permissions/roles";
import { resetStaffPassword } from "@/lib/services/admins";
import { idParamSchema } from "@/lib/validation/common";

/**
 * Issues a temporary password to another staff member who forgot theirs. It
 * appears in this response exactly once and is never written to the audit log.
 */
export const POST = defineRoute({
  capability: Capability.ADMINS_MANAGE,
  rateLimit: RateLimits.adminWrite,
  params: idParamSchema,
  handler: async ({ principal, params, audit }) => {
    const { tempPassword, email } = await resetStaffPassword(principal.userId, params.id);

    await recordAudit(
      actorFromPrincipal(principal),
      {
        action: AuditAction.ADMIN_PASSWORD_RESET,
        resourceType: "staff-account",
        resourceId: params.id,
        description: `Issued a temporary password to ${email}`,
      },
      audit,
    );

    return ok({ tempPassword });
  },
});
