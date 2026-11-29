# Moving sign-in to Better Auth

Status: plan agreed 2026-11-28; steps 1 (compatibility check), 2 (schema) and 3 (sign-in setup) done. The app does not use Better Auth yet. There are no real users or passwords, so nothing has to be converted: the old tables can be dropped at the end.

## What the compatibility check showed (Better Auth 1.7, Drizzle adapter, our real `user` table)
- It works against our `user` table once the table has `name`, `email_verified`, `image`, `updated_at`, `display_username`, `two_factor_enabled` (all with defaults), plus its own `session`, `account`, `verification` and `two_factor` tables. UUID ids work (`advanced.database.generateId: "uuid"`).
- A user with no email (a parent who signs in by phone) can be created; our `email` column stays nullable.
- Username sign-in works. Enrolling TOTP gives a secret and 10 backup codes; once enrolled, sign-in answers `twoFactorRedirect` and issues **no** session until the code is verified.
- A session can be issued from our own code (a plugin endpoint calling `createSession` and `setSessionCookie`) and is then read normally. This is how parent first login will work.
- Not provided by Better Auth, so they stay our code: staff must have 2FA, forced password set, parent first login by phone claim, one sign-in counter across email, username and phone, session length by portal, the `Principal` with its portals and branches.

## Design
- Better Auth owns: credentials (`account.password`), sessions, TOTP and backup codes, password change and reset, lockout after failed codes.
- We keep: `Principal` and `restriction`, computed from state, not from a flag on the session: no credential `account` row means `set_password`; staff with no verified authenticator means `mfa_setup`; an enrolled user never has a session before the code is verified. The `/api/v1/auth/*` routes keep their shapes, so the login page and every API route type stay as they are.
- Our code also keeps: identifier lookup (email, username, phone with two possible accounts), the parent first-login checks under the user-row lock (`firstLoginStillValidIn`), our identifier and address rate limits (as before-hooks), audit, disabled users (no new sessions; existing ones revoked).
- Passwords use Better Auth's own hashing (scrypt, pure JavaScript). That removes the native `@node-rs/argon2` module from the build.

## Steps (each leaves the app working and tested)
1. Compatibility check and this plan. Done.
2. Done: `better-auth` added; migration `0001_better_auth` adds six columns to `user` (`name`, `email_verified`, `image`, `updated_at`, `display_username`, `two_factor_enabled`, all with defaults) and the tables `session`, `account`, `verification`, `two_factor` next to the old ones; Drizzle schema and snapshot; `packages/auth/test/better-auth-schema.test.ts` shows Better Auth working on the migrated schema (username sign-in, authenticator and two-step sign-in, a session issued by our own code, a user with no email, cascade on delete).
3. Done: `createBetterAuth(db, options)` (`packages/auth/src/better-auth.ts`): Better Auth with the username (case-sensitive, any non-blank name, so `parent-<phone>` works) and two-factor plugins, sign-up off, and our `POST /sign-in/identifier` (email, username or parent phone; limits per address, identifier and account; one uniform failure; it hands over to Better Auth's own sign-in so an enrolled user gets `twoFactorRedirect` and no session). A session is created only for an active user and lasts 12 hours for staff, 30 days for everyone else. Tests in `better-auth.test.ts`.
4. The cutover, in one step because the domain reads passwords from `user.password_hash` today and the two cannot run side by side: parent first login (our endpoint: our limits, `findFirstLoginUser`, the user-row lock and `firstLoginStillValidIn`, then a session through Better Auth), setting the first password (writes the `credential` account), change password, reset of a parent's password, authenticator enrolment (Better Auth asks for the password again when enrolling), `resetMfa`, sign-out and sign-out everywhere (Better Auth sessions), `purgeExpired`; `resolveIdentity`/`needsPasswordSetup` and the first-login queries read the credential account instead of `password_hash`; `restriction` is computed from state (no credential account: `set_password`; staff with no enrolled authenticator: `mfa_setup`; an enrolled user has no session before the code, so `mfa` is the `twoFactorRedirect` answer to sign-in). `createAuthService` keeps its role as the single entry for the API, now over Better Auth; the API's cookie handling forwards Better Auth's `Set-Cookie`.
5. Done: the old service, argon2, `crypto.ts`, the TOTP verifier, `test/auth.test.ts` and the dual-read in the domain are gone; migration `0002_drop_old_sign_in` drops `auth_session`, `user_two_factor` and `user.password_hash` (`auth_rate_limit` stays: our limiter keeps using it). What `auth.test.ts` covered is in `test/service.test.ts` (numeric usernames, per-account counters, equal password work, credential changes committing with their side effects, branch-scoped resets), in `better-auth.test.ts` and in the domain tests. `createAuthService` / `AuthService` are now the names of the Better Auth service. Nothing else in the repository reads or writes the removed tables.
6. Later, optional: password reset by email, passkeys, a list of active sessions.

## To handle in step 3 (found while doing step 2)
- Parent logins are named `parent-<phone>`; Better Auth's default username rule refuses the hyphen, so `usernameValidator` must allow our names. The plugin also lower-cases usernames; ours are lower-case already (staff usernames are the open question).
- Better Auth 1.7 asks where a user came from when it creates one (`method`); our own code uses `"admin"`. Accounts are created by our code (`createFirstAdmin`, the guardian and staff services), never by Better Auth's sign-up, so sign-up stays off.
- Better Auth types `email` as required, ours is nullable (phone-only parents): it works at runtime; the types need a cast where we create such users.

## Things the API layer has to do in step 4 (found in step 3)
- Better Auth's HTTP router is not mounted; the API calls `auth.api`. The cookie is `sms.session_token` (`__Secure-sms.session_token` over https), so the sign-in gate in `apps/admin/src/proxy.ts` must look for either.
- The visitor's address reaches the limiter in the `x-sms-client-ip` header, which the API layer sets from the connection (the same peer-address and `trustProxy` rules as now) after removing any copy sent by the client.
- `auth.api` calls made with `asResponse: true` return errors as 4xx responses, not exceptions: map `INVALID_CREDENTIALS` to `invalid_credentials` (401) and `RATE_LIMITED` to `rate_limited` (429).

## Step 4 sub-steps
- 4a (done): the domain reads passwords and sessions from both worlds. A user "has a password" if `user.password_hash` is set or a credential account (`account.provider_id = 'credential'`) holds one; first-login checks, `resolveIdentity` and the first-password write (`setInitialCredentialIn`, stored once under the user-row lock) use that rule. Disabling a user and changing a parent's phone end sessions in both `auth_session` and Better Auth's `session` (`revokeSessionsIn`).
- 4b (done): `createBetterAuthService` (`packages/auth/src/better-auth-service.ts`), same methods and `Principal` as the old service, not used by the API yet. What differs, because of Better Auth's two-step sign-in:
  - `signIn` returns a session, or `{ mfaRequired, challenge }` for a user with an authenticator; `verifyMfa({ challenge, code })` gives the session. A session that exists is therefore always fully verified, and the restriction `mfa` never occurs. Staff without an authenticator still get a session restricted to `mfa_setup`.
  - `beginMfaEnrollment` now needs the account's password (Better Auth requires it) and returns the recovery codes with the secret: show them only after `confirmMfaEnrollment` succeeded. Confirming replaces the session (new token returned) and ends the account's other sessions, so a session made before the authenticator existed cannot outlive the enrolment.
  - Code attempts at sign-in use Better Auth's counters (five wrong codes end a challenge; ten in a row lock the second step for 15 minutes). Our `code:` limiter stays for enrolment confirmation.
  - Sessions are fixed-length (`disableSessionRefresh`): using one never extends it, so staff keep their 12 hours.
  - `createBetterAuth` gained `/sign-in/first-login` (our limits, session made under the user-row lock after re-checking the lookup) and sets `last_login_at` for every new session.
- 4c (done): the API layer (`createDefaultApi`) builds `createBetterAuth` and `createBetterAuthService`; the admin app, `proxy.ts` and the API's own `sms_session` cookie are unchanged (the cookie now holds Better Auth's signed session value, so the gate needs no change).
  - New: the `sms_session_mfa` cookie holds the second-step challenge (httpOnly, 10 minutes); the CSRF guard covers it like the session cookie. `sign-in` answers `{ mfaRequired: true }` for an account with an authenticator; `mfa/verify` gives the session. `mfa/begin` takes `{ password }`; `mfa/confirm` sets the replacement session cookie.
  - The login form handles the challenge step, asks nothing new of the user (it sends the password just typed to start the authenticator setup), shows the recovery codes only after the first code was accepted, and returns to the sign-in step if the challenge is gone.
  - `createFirstAdmin` writes the user and its credential account in one transaction (Better Auth's hash); it no longer touches `user.password_hash`. No accounts existed, so nothing was migrated.

## Decisions taken (say if you disagree)
- Better Auth does not refuse an authenticator code that was already used inside its 30-second window (the old service did, RFC 6238 one-use rule). Someone who watched a code being typed could reuse it within about a minute, but would still need the password. Accepted for now; say if you want it closed (it needs a custom check around `verifyTOTP`).
- Better Auth's scrypt instead of argon2.
- Better Auth stores session tokens as given in its table; ours stored only a hash. Accepted for the simplicity; the cookie is signed.
- `name` is a required Better Auth field: it holds the display name and is filled when an account is created.
