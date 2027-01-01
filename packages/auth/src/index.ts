export { createAuthService, type AuthService, type Principal, type Restriction, type SignedIn, type SignInResult } from "./service";
export { checkPassword, MIN_PASSWORD_LENGTH } from "./password";
export { totp } from "./totp";
export { hit as countAttempt } from "./rate-limit";
export { createFirstAdmin } from "./bootstrap";
export { hashPassword } from "better-auth/crypto";
export { createBetterAuth, accountSignInKey, signInKey, type BetterAuthOptions, type SmsAuth } from "./better-auth";
