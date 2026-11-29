import { ServiceError } from "@workspace/domain";

export const MIN_PASSWORD_LENGTH = 10;

/** The rules a new password must meet (hashing is Better Auth's). */
export function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) throw new ServiceError("weak_password", `Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  if (password.length > 200) throw new ServiceError("weak_password", "The password is too long.");
  if (/^(.)\1+$/.test(password) || /^(0123456789|1234567890|password)/i.test(password)) throw new ServiceError("weak_password", "Choose a less guessable password.");
}
