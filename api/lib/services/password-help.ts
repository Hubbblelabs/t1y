import "server-only";

import { NotFoundError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/prisma";
import { resolveHousehold } from "@/lib/services/households";

/**
 * "I forgot my password" — the request half of the admin-assisted reset.
 *
 * There is no email-based reset (no working outbound email, and families sign
 * in with a phone number or child ID as often as an email). Instead the
 * request lands in the coordinators' existing support inbox, where they see it,
 * issue a temporary password from the participant's page
 * (`resetParticipantPassword`) and pass it on. The family is then forced to
 * choose their own password on first sign-in.
 */

/** Subject used to find and close these threads; shown in the inbox. */
export const PASSWORD_RESET_SUBJECT = "Password reset requested";

const REQUEST_BODY =
  "I forgot my password. Please issue me a temporary password so I can sign in.";

/**
 * Files a password-reset request for whoever `identifier` (email, phone or
 * child ID — the same things the sign-in screen accepts) belongs to.
 *
 * Silent for an identifier that matches nobody: the endpoint answers the same
 * either way, so it cannot be used to discover which emails or phone numbers
 * are registered. Asking again while a request is already open just moves it
 * back to the top of the inbox instead of piling up duplicates.
 */
export async function requestPasswordHelp(identifier: string): Promise<void> {
  let household;
  try {
    household = await resolveHousehold(identifier);
  } catch (error) {
    if (error instanceof NotFoundError) return;
    throw error;
  }

  // File it against an active child where there is one, so the inbox entry
  // names an account a coordinator can actually reset.
  const target =
    household.children.find((child) => child.status === "ACTIVE") ??
    household.children[0];
  if (!target) return;

  const userIds = household.children.map((child) => child.userId);
  const open = await prisma.supportThread.findFirst({
    where: { userId: { in: userIds }, subject: PASSWORD_RESET_SUBJECT, status: { not: "CLOSED" } },
    select: { id: true },
  });

  if (open) {
    await prisma.supportThread.update({
      where: { id: open.id },
      data: { status: "AWAITING_REPLY", lastMessageAt: new Date() },
    });
    return;
  }

  await prisma.supportThread.create({
    data: {
      userId: target.userId,
      subject: PASSWORD_RESET_SUBJECT,
      status: "AWAITING_REPLY",
      lastMessageAt: new Date(),
      messages: {
        create: { authorId: target.userId, authorRole: "PARENT", body: REQUEST_BODY },
      },
    },
  });
}
