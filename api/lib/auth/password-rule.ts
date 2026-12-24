/**
 * The password rule, decided by the study team: at least 8 characters, with
 * both letters and numbers. No capitals or symbols are demanded.
 *
 * Shared so the server, which enforces it, and the admin forms, which explain it
 * before sending, cannot drift apart. The mobile app checks the same thing.
 */
export const PASSWORD_RULE_MESSAGE =
  "Use at least 8 characters, with both letters and numbers.";

export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string") return null;
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return PASSWORD_RULE_MESSAGE;
  }
  return null;
}
