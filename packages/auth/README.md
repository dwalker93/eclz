# @workspace/auth

Sign-in for the student management system, on [Better Auth](https://www.better-auth.com) (Drizzle adapter, plugins `username` and `twoFactor`) with our own rules around it. Server only. Better Auth's HTTP router is never mounted: the API layer calls `auth.api.*` through `createAuthService` and keeps its own cookies.

```ts
const betterAuth = createBetterAuth(db, { secret: process.env.AUTH_SECRET!, baseURL: "https://admin.example.com", trustedOrigins: [...] }); // secret: 32+ characters, never committed
const auth = createAuthService(db, betterAuth);
```

`createBetterAuth` is the Better Auth instance (tables `user`, `session`, `account`, `verification`, `two_factor`; options in `BetterAuthOptions`). It adds three things of ours: `signInIdentifier` (email, username or a parent's phone, with the limits below), `signInFirstLogin` (a parent's first sign-in by phone) and the session rules (staff 12 hours, others 30 days, fixed: using a session never extends it). `createAuthService` is what the API calls.

## Flows

| Call | What it does |
|---|---|
| `signIn({ identifier, password, ip?, userAgent? })` | Email, username or a parent's phone plus password. Every credential failure is `invalid_credentials` and costs the same number of password checks; an exhausted attempt budget is the separate outcome `rate_limited` (callers show a retry-later message, not a credential error). Returns a session `{ token, expiresAt, principal }`, or `{ mfaRequired: true, challenge }` for a user with an authenticator. |
| `verifyMfa({ challenge, code })` | Finishes that sign-in with an authenticator code or a one-time recovery code (spacing and a missing hyphen forgiven, case exact; a grouped authenticator code such as `123 456` is fine) and gives the session. Five wrong codes end a challenge; ten in a row lock the account's second step for 15 minutes (Better Auth's counters). |
| `firstLogin({ phone })` | A parent's first sign-in with the phone number alone, only while the account has no password and no authenticator (an account with one always signs in with password and code). The session is restricted to `set_password`. The lookup runs before the session is made, so the conditions (same phone, active, no password, portal on, module on, no staff or lecturer role) are checked again under the user lock; if any changed, no session is issued. |
| `setPassword({ token, newPassword })` | Ends the first login. Signs out the account's other sessions. |
| `authenticate(token)` | The `Principal` for a token, or `unauthenticated`. Read `principal.restriction` and `principal.portals`. |
| `beginMfaEnrollment({ token, password })` / `confirmMfaEnrollment({ token, code })` | Enrolment: the password, then the secret, otpauth link and 10 recovery codes (show the codes only after the confirmation succeeded); then the first code turns it on. Confirming replaces the session (new token) and ends the account's other sessions: they are ended before the code is checked and again, with the audit row, afterwards; if that second step fails, every session of the account is ended and the person signs in with the code. |
| `changePassword`, `signOut`, `signOutEverywhere` | As named. Changing a password needs the current one and ends the other sessions and the account's pending second-step challenges. `signOut` is repeatable (an absent session is fine) but a storage failure is raised, so the caller does not report success. |
| `resetParentPassword({ guardianId, actor })` | Needs `guardians.manage` in a branch of one of the parent's students (or all branches). Clears the password and the authenticator (the account returns to the first-login state, which has none) and ends all sessions and pending challenges, under the user-row lock. Refused for parents who are also staff or lecturers. |
| `issueStudentPassword({ studentId, actor })` | Staff with `students.update` on the student get a random temporary password for the student's login (returned once, never stored in clear). Sets or replaces the password, ends every session and pending challenge of the account, keeps an authenticator if there is one. Refused for a student with no login, a disabled login, or an account that is also staff, lecturer or parent. The student should change it at once; that is not enforced. |
| `resetMfa({ userId, actor })` | Root administrator only, never for themselves. The user enrols again at the next sign-in. |
| `assertReady(principal)`, `requirePortal(principal, portal)` | Guards for the API layer. |
| `purgeExpired()` | Housekeeping job for expired sessions, expired challenges and old counters. |

A session token is the value of the session cookie as Better Auth set it. `principal.restriction` is `set_password` (first parent login), `mfa_setup` (staff must enrol an authenticator) or `null`; while it is set, every portal in `principal.portals` is false. A user with an authenticator never has a session before the code, so a session that exists is fully verified.

## Rules

- **Limits** (`auth_rate_limit`, kept in the database so they work across servers): 10 failures per identifier and 10 per account per 15 minutes (an account has one budget across its email, username and phone; a locked account is skipped so it cannot stop another account's owner), 60 per client address, 5 first logins per phone number and 30 per address. The client address is read from our own header only.
- **First administrator:** `createFirstAdmin(db, { email, password })` (script: `bun run create-admin` with `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` from a hidden prompt or secret manager) makes a user, its credential account, the all-branches `root_admin` role and its audit row in one transaction (a failure leaves nothing, so the command can be run again), and refuses when one already exists; the account enrols an authenticator at its first sign-in.
- **Demo logins** (development and staging only): `bun run seed-demo` with `DATABASE_URL` and `DEMO_PASSWORD` (hidden prompt) registers three demo families (a parent with no password yet, a parent with one, an adult student) after the seed and `create-admin`. Safe to repeat; refuses with `NODE_ENV=production`.
- **Passwords** are hashed by Better Auth (scrypt, stored in `account.password` of the `credential` account); `checkPassword` is our length and guessability rule.
- **Credential changes** (first password, change, reset, enrolment) run under a lock on the user row and commit with their audit row and the end of the other sessions, or not at all. **The exception is turning the authenticator on:** Better Auth does that in its own transaction, so the other sessions are ended before the code is checked; a wrong code therefore fails the enrolment but still leaves those other sessions ended. It is not atomic. If anything fails after Better Auth accepted the code, we try to end every session of the account and to mark the secret verified so the person can sign in again with the code. That cleanup is best effort: if the storage rejects it too, the original error is rethrown and the account may need the same cleanup done by an administrator (`resetMfa`). Disabling a user or changing a parent's phone ends their sessions in the same transaction (the domain does this).

## Known differences from a hand-written sign-in

- An authenticator code can be used again within its 30-second window (Better Auth does not refuse a reused code; the password is still needed).
- A session is made by Better Auth after the password check, not under the user-row lock: a password change, reset or disable that commits anywhere between the password check and the session insert can still let that one session through. The new-session hook refuses a user who is not active, which closes all but that instant.
- The second step is guarded against a credential change in the gap between Better Auth consuming the challenge and making the session: `verifyMfa` takes the user-row lock afterwards and discards the session if the challenge is older than the account's last password change (or the password or authenticator is gone). A password change stamps the credential with real time for this comparison.
- Better Auth marks a recovery code used and then makes the session in two steps we cannot join: if the second fails the person loses that code (they have ten) and signs in again. Turning the authenticator on is also several steps in Better Auth (flag on, new session, old session deleted, secret marked verified). A password-only session made by another sign-in in the instant between the flag turning on and our final cleanup passes as verified until that cleanup ends it (a few milliseconds of our own code); closing that fully needs a per-session "code verified" marker, which is not built. See `confirmMfaEnrollment` for the rest.

## Not in this package

Cookies and request handling (the API layer sets the cookie from `token` and passes the client address), sending the one-time SMS code on first login (a possible extra), password reset by email, and a staff "set temporary password" screen.

## Tests

`bun test --timeout 60000` runs `test/service.test.ts` (the service), `better-auth.test.ts` (the sign-in endpoint and its limits) and `better-auth-schema.test.ts` (Better Auth on our schema) on PGlite with every migration applied.
