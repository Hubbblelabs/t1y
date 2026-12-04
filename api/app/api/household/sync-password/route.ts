import { defineRoute } from "@/lib/api/handler";
import { RateLimits } from "@/lib/api/rate-limit";
import { ok } from "@/lib/api/response";
import { syncHouseholdPassword } from "@/lib/services/households";

/**
 * POST /api/household/sync-password — called by the app straight after a family
 * changes their password.
 *
 * The password change itself is Better Auth's, and it only touches the one
 * account that was signed in. This finishes the job: the new password is copied
 * to the household's other children (who share it), and the "must change
 * password" flag left by an admin reset is cleared. See `syncHouseholdPassword`.
 */
export const POST = defineRoute({
  rateLimit: RateLimits.write,
  handler: async ({ principal }) => {
    const accounts = await syncHouseholdPassword(principal.userId);
    return ok({ accounts });
  },
});
