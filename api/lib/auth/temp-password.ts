import "server-only";

import { randomBytes } from "node:crypto";

import { passwordProblem } from "@/lib/auth/password-rule";

// No look-alike characters (I, l, 1, O, 0): these get read out and retyped.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

/** A temporary password for one person to hand to another. Meets the password rule. */
export function generateTempPassword(length = 14): string {
  for (;;) {
    const bytes = randomBytes(length);
    let password = "";
    for (let i = 0; i < length; i++) password += ALPHABET[bytes[i]! % ALPHABET.length];
    if (!passwordProblem(password)) return password;
  }
}
