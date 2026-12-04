import { z } from "zod";

import { defineRoute } from "@/lib/api/handler";
import { ok } from "@/lib/api/response";
import { requestPasswordHelp } from "@/lib/services/password-help";

/**
 * POST /api/password-help — "I forgot my password, ask the coordinator".
 *
 * Public by necessity (the person cannot sign in), so it is deliberately
 * boring: it always answers the same thing whether or not the identifier
 * matches an account, and it is tightly rate-limited per IP so it cannot be
 * used to flood the support inbox.
 *
 * `csrfExempt` is correct here: the endpoint authenticates nothing and acts on
 * no ambient cookie, and the Flutter app (a native client) sends no `Origin`.
 */
export const POST = defineRoute({
  auth: "public",
  csrfExempt: true,
  rateLimit: { bucket: "password-help", limit: 5, windowSeconds: 900 },
  body: z.object({ identifier: z.string().trim().min(3).max(254) }),
  handler: async ({ body }) => {
    await requestPasswordHelp(body.identifier);
    return ok({
      requested: true,
      message: "Your request has been sent. A coordinator will share a temporary password with you.",
    });
  },
});
