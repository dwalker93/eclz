import { randomInt } from "node:crypto";
import { and, eq, lt, ne } from "drizzle-orm";
import { authRateLimit, baAccount, baSession, baTwoFactor, baVerification, guardian, lecturer, student, user } from "@workspace/db/schema";
import {
  authorizeAnywhere,
  canonicalUuid,
  endChallengesIn,
  guardianInScope,
  isRootAdmin,
  requirePermission,
  requireStudent,
  resolveIdentity,
  revokeSessionsIn,
  ServiceError,
  setInitialCredentialIn,
  writeAudit,
  type Db,
  type Identity,
  type Tx,
} from "@workspace/domain";
import type { SmsAuth } from "./better-auth";
import { checkPassword } from "./password";
import { clear, hit } from "./rate-limit";

/** What `principal.restriction` can be: `set_password` (first parent login) or `mfa_setup` (staff must enrol an authenticator first). */
export type Restriction = "set_password" | "mfa_setup" | null;

/** Who is calling. `portals` are all false while a `restriction` is open, so a half-signed-in session opens nothing. */
export interface Principal {
  userId: string;
  sessionId: string;
  identity: Identity;
  portals: Identity["portals"];
  restriction: Restriction;
}

export interface SignedIn {
  token: string;
  expiresAt: Date;
  principal: Principal;
}

const MINUTE = 60_000;
const CODE_TRIES = { limit: 8, windowMs: 10 * MINUTE };
const PASSWORD_TRIES = { limit: 10, windowMs: 15 * MINUTE };

/** What a sign-in gives: a session, or, for a user with an authenticator, a challenge that `verifyMfa` turns into a session. */
export type SignInResult = SignedIn | { mfaRequired: true; challenge: string };

/** An authenticator code as typed: apps show it grouped ("123 456"), so spaces are dropped. */
const authenticatorCode = (raw: string) => raw.replace(/\s+/g, "");

/**
 * A recovery code as typed. Better Auth issues them as ten letters and digits with a hyphen in the middle ("ab3Dk-9xQpz") and compares them exactly, so
 * case matters. What is forgiven is spacing and a missing hyphen: "ab3Dk 9xQpz" and "ab3Dk9xQpz" are read as the code that was shown.
 */
const recoveryCode = (raw: string) => {
  const t = raw.replace(/\s+/g, "");
  return /^[A-Za-z0-9]{10}$/.test(t) ? `${t.slice(0, 5)}-${t.slice(5)}` : t;
};

function assertReadyPrincipal(principal: Principal): void {
  if (principal.restriction === "set_password") throw new ServiceError("password_setup_required", "Set a password first.");
  if (principal.restriction === "mfa_setup") throw new ServiceError("mfa_setup_required", "Set up two-step sign-in first.");
}

/**
 * The service the API layer talks to, over Better Auth (`createBetterAuth`). Better Auth's two-step sign-in shapes it:
 * - A user with an authenticator gets no session from `signIn`, only a challenge; `verifyMfa({ challenge, code })` gives the session. So a session that
 *   exists is always fully verified. Staff who have not enrolled yet still get a session, restricted to `mfa_setup`.
 * - Starting the enrolment needs the account's password (`beginMfaEnrollment`), and confirming it replaces the session (a new token comes back) and ends
 *   the account's other sessions, so a session made before the authenticator existed cannot outlive the enrolment.
 * A session token here is the value of the session cookie, exactly as Better Auth set it.
 */
export function createAuthService(db: Db, auth: SmsAuth, opts: { now?: () => Date; issuer?: string } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();
  const bad = () => new ServiceError("invalid_credentials", "Wrong sign-in details.");
  const noSession = () => new ServiceError("unauthenticated", "Please sign in.");
  const ready = auth.$context;

  const cookieNames = async () => {
    const c = await ready;
    return { session: c.authCookies.sessionToken.name, challenge: c.createAuthCookie("two_factor").name };
  };
  const cookieHeader = async (kind: "session" | "challenge", value: string) => new Headers({ cookie: `${(await cookieNames())[kind]}=${value}` });
  /** The value of the cookie that Better Auth set on this response, or null (also null when it was cleared). */
  const cookieValue = async (res: Response, kind: "session" | "challenge"): Promise<string | null> => {
    const name = (await cookieNames())[kind];
    const line = res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
    const v = line?.split(";")[0]?.slice(name.length + 1);
    return v ? v : null;
  };
  /** Better Auth answers errors as responses (`asResponse`); this reads the error code of one. */
  const errorCode = async (res: Response): Promise<string> => ((await res.json().catch(() => ({}))) as { code?: string }).code ?? "";

  async function principalFor(userId: string, sessionId: string): Promise<Principal | null> {
    const identity = await resolveIdentity(db, userId);
    if (!identity?.active) return null;
    const [u] = await db.select({ twoFactorEnabled: user.twoFactorEnabled }).from(user).where(eq(user.id, userId));
    // Staff must have an authenticator. Anyone else who has one only has a session through the code, so there is nothing more to ask of such a session.
    const restriction: Restriction = identity.needsPasswordSetup ? "set_password" : identity.portals.admin && !u?.twoFactorEnabled ? "mfa_setup" : null;
    const closed = { admin: false, lecturer: false, student: false, parent: false };
    return { userId, sessionId, identity, portals: restriction ? closed : identity.portals, restriction };
  }

  /** The session behind a token and its user's principal, or null. Better Auth checks the signature and the end time. */
  /** Sets or replaces the password of an active account with a random one, returned once; ends the account's sessions. `allowed` is checked under the user-row lock. */
  async function giveTemporaryPassword(actor: string, userId: string, missing: string, refusal: string, allowed: (identity: Identity) => boolean): Promise<{ userId: string; password: string }> {
    const password = temporaryPassword();
    const hash = await (await ready).password.hash(password);
    await db.transaction(async (tx) => {
      const [u] = await tx.select({ status: user.status }).from(user).where(eq(user.id, userId)).for("update");
      if (!u) throw new ServiceError("not_found", missing);
      if (u.status !== "active") throw new ServiceError("forbidden", "This login is disabled; enable it first.");
      const identity = await resolveIdentity(tx, userId);
      if (!identity || !allowed(identity)) throw new ServiceError("forbidden", refusal);
      const [cur] = await tx.select({ id: baAccount.id }).from(baAccount).where(and(eq(baAccount.userId, userId), eq(baAccount.providerId, "credential")));
      if (cur) await tx.update(baAccount).set({ password: hash, updatedAt: new Date() }).where(eq(baAccount.id, cur.id));
      else await tx.insert(baAccount).values({ accountId: userId, providerId: "credential", userId, password: hash });
      await revokeSessionsIn(tx, userId);
      await writeAudit(tx, { actor, action: "user.temporary_password_issued", entityType: "user", entityId: userId });
    });
    return { userId, password };
  }

  async function lookup(token: string | null | undefined) {
    if (!token) return null;
    const found = await auth.api.getSession({ headers: await cookieHeader("session", token), query: { disableCookieCache: true } }).catch(() => null);
    if (!found) return null;
    const principal = await principalFor(found.session.userId, found.session.id);
    return principal ? { session: found.session, principal } : null;
  }
  async function openSession(token: string) {
    const found = await lookup(token);
    if (!found) throw noSession();
    return found;
  }
  async function signedIn(token: string): Promise<SignedIn> {
    const found = await lookup(token);
    if (!found) throw noSession();
    return { token, expiresAt: found.session.expiresAt, principal: found.principal };
  }

  /**
   * Locks the user row and confirms the caller's session still exists and has not expired, so a credential change cannot outlive the session that asked
   * for it: not one deleted, and not one that ran out while the operation was hashing or waiting.
   */
  async function lockUserAndSession(tx: Tx, userId: string, sessionId: string) {
    const [u] = await tx.select().from(user).where(eq(user.id, userId)).for("update");
    const [alive] = await tx.select({ expiresAt: baSession.expiresAt }).from(baSession).where(eq(baSession.id, sessionId));
    if (!u || !alive || alive.expiresAt <= now()) throw noSession();
    return u;
  }
  /** Ends the account's other sessions and its pending second-step challenges: nothing made before a credential change may finish a sign-in after it. */
  const revokeOthers = async (q: Db | Tx, userId: string, keepSessionId: string) => {
    await q.delete(baSession).where(and(eq(baSession.userId, userId), ne(baSession.id, keepSessionId)));
    await endChallengesIn(q, userId);
  };
  const credentialOf = async (q: Db | Tx, userId: string) => (await q.select().from(baAccount).where(and(eq(baAccount.userId, userId), eq(baAccount.providerId, "credential"))))[0] ?? null;

  /** Turns the response of a verified second step into a session. */
  async function sessionFrom(res: Response): Promise<SignedIn> {
    const token = await cookieValue(res, "session");
    if (!token) throw noSession();
    return signedIn(token);
  }

  return {
    // ---- sign in

    /**
     * Email, username or (parent accounts) phone plus password, with the limits and the single uniform failure of `createBetterAuth`. A user with an authenticator
     * gets `{ mfaRequired, challenge }` and no session until `verifyMfa`.
     */
    async signIn(input: { identifier: string; password: string; ip?: string | null; userAgent?: string | null }): Promise<SignInResult> {
      const headers = new Headers();
      if (input.ip) headers.set("x-sms-client-ip", input.ip);
      if (input.userAgent) headers.set("user-agent", input.userAgent);
      const res = (await auth.api.signInIdentifier({ body: { identifier: input.identifier, password: input.password }, headers, asResponse: true })) as Response;
      if (!res.ok) {
        const code = await errorCode(res);
        if (code === "RATE_LIMITED") throw new ServiceError("rate_limited", "Too many attempts. Try again later.");
        if (code === "INVALID_CREDENTIALS") throw bad();
        throw new Error(`sign-in failed (${res.status} ${code})`);
      }
      const body = (await res.json()) as { twoFactorRedirect?: boolean };
      if (body.twoFactorRedirect) {
        const challenge = await cookieValue(res, "challenge");
        if (!challenge) throw new Error("no second-step challenge was issued");
        return { mfaRequired: true, challenge };
      }
      const token = await cookieValue(res, "session");
      if (!token) throw new Error("no session was issued");
      const out = await signedIn(token);
      // A credential change between the password check and the session is handled where the password is checked (`createBetterAuth`, the identifier sign-in).
      return out;
    },

    /**
     * The first half of a parent's first sign-in: sends a code to the phone. It succeeds for any phone number, registered or not.
     */
    async requestFirstCode(input: { phone: string; ip?: string | null }): Promise<void> {
      const headers = new Headers();
      if (input.ip) headers.set("x-sms-client-ip", input.ip);
      const res = (await auth.api.signInFirstCode({ body: { phone: input.phone }, headers, asResponse: true })) as Response;
      if (res.ok) return;
      const code = await errorCode(res);
      if (code === "RATE_LIMITED") throw new ServiceError("rate_limited", "Too many codes were asked for. Try again later.");
      if (code === "SMS_OFF") throw new ServiceError("module_disabled", "First-time sign-in by SMS is not available. Please contact your institute.");
      if (code === "INVALID_PHONE") throw new ServiceError("invalid_input", "Enter a Sri Lankan phone number.");
      throw new Error(`first sign-in code failed (${res.status} ${code})`);
    },

    /**
     * A parent's first sign-in with the phone number and the code sent to it, possible only while the account has no password. The session it
     * gives is restricted to `set_password`: it opens nothing else until `setPassword` is done.
     */
    async firstLogin(input: { phone: string; code: string; ip?: string | null; userAgent?: string | null }): Promise<SignedIn> {
      const headers = new Headers();
      if (input.ip) headers.set("x-sms-client-ip", input.ip);
      if (input.userAgent) headers.set("user-agent", input.userAgent);
      const res = (await auth.api.signInFirstLogin({ body: { phone: input.phone, code: input.code }, headers, asResponse: true })) as Response;
      if (!res.ok) {
        const code = await errorCode(res);
        if (code === "RATE_LIMITED") throw new ServiceError("rate_limited", "Too many attempts. Try again later.");
        if (code === "INVALID_CODE") throw new ServiceError("invalid_code", "That code is wrong or has expired. Ask for a new one.");
        throw new Error(`first login failed (${res.status} ${code})`);
      }
      return sessionFrom(res);
    },

    /** Who is behind this token, or `unauthenticated`. Check `principal.restriction` and `principal.portals` before serving anything. */
    async authenticate(token: string | null | undefined): Promise<Principal> {
      const found = await lookup(token);
      if (!found) throw noSession();
      return found.principal;
    },

    /**
     * Ends the session behind a token. Already gone (or never valid) is fine, so a repeated sign-out succeeds; a failure of the storage is not swallowed, so the
     * caller does not tell the person they are signed out while the session is still valid.
     */
    async signOut(token: string): Promise<void> {
      const found = await auth.api.getSession({ headers: await cookieHeader("session", token), query: { disableCookieCache: true } });
      if (found) await db.delete(baSession).where(eq(baSession.id, found.session.id));
    },

    async signOutEverywhere(userId: string): Promise<void> {
      await revokeSessionsIn(db, userId);
    },

    // ---- passwords

    /** Ends the first parent login: saves the first password, signs out every other session of the account. */
    async setPassword(input: { token: string; newPassword: string }): Promise<Principal> {
      const { session, principal } = await openSession(input.token);
      if (principal.restriction !== "set_password") throw new ServiceError("forbidden", "A password is already set.");
      checkPassword(input.newPassword);
      const passwordHash = await (await ready).password.hash(input.newPassword);
      // The password, its audit row and the end of every other session commit together or not at all.
      await db.transaction(async (tx) => {
        await lockUserAndSession(tx, session.userId, session.id);
        await setInitialCredentialIn(tx, { userId: session.userId, passwordHash });
        await revokeOthers(tx, session.userId, session.id);
      });
      return (await principalFor(session.userId, session.id))!;
    },

    /** Needs the current password. Signs out the account's other sessions. Audited (J3). */
    async changePassword(input: { token: string; currentPassword: string; newPassword: string }): Promise<void> {
      const { session, principal } = await openSession(input.token);
      // A credential change needs a session that is fully signed in: not one still waiting for a first password or an enrolment.
      assertReadyPrincipal(principal);
      await hit(db, `pw:${session.userId}`, PASSWORD_TRIES, now());
      const cred = await credentialOf(db, session.userId);
      const c = await ready;
      if (!cred?.password || !(await c.password.verify({ hash: cred.password, password: input.currentPassword }))) throw bad();
      checkPassword(input.newPassword);
      const passwordHash = await c.password.hash(input.newPassword);
      await db.transaction(async (tx) => {
        await lockUserAndSession(tx, session.userId, session.id);
        // The password verified above must still be the current one, or two changes could both pass on the old password.
        const cur = await credentialOf(tx, session.userId);
        if (!cur || cur.password !== cred.password) throw bad();
        // Real time, not the injected clock: `verifyMfa` compares it with when a challenge was made (by Better Auth, on the real clock).
        await tx.update(baAccount).set({ password: passwordHash, updatedAt: new Date() }).where(eq(baAccount.id, cur.id));
        await writeAudit(tx, { actor: session.userId, action: "user.password_changed", entityType: "user", entityId: session.userId });
        await revokeOthers(tx, session.userId, session.id);
      });
    },

    /**
     * A parent forgot the password: staff with `guardians.manage` clear it, every session ends, and the parent signs in again with the
     * phone number and sets a new one. Refused for anyone who is also staff or a lecturer, whose accounts must never fall back to phone-only entry. Audited (J3).
     */
    async resetParentPassword(input: { guardianId: string; actor: string }): Promise<void> {
      if (!(await authorizeAnywhere(db, input.actor, "guardians.manage"))) throw new ServiceError("forbidden", "You may not reset parent passwords.");
      await db.transaction(async (tx) => {
        const [g] = await tx.select({ userId: guardian.userId }).from(guardian).where(eq(guardian.id, input.guardianId));
        if (!g?.userId) throw new ServiceError("not_found", "That parent has no login.");
        // The same row lock as setPassword, held to the end: the credential cannot be deleted while a first password is being stored, or the reverse.
        await tx.select({ id: user.id }).from(user).where(eq(user.id, g.userId)).for("update");
        const identity = await resolveIdentity(tx, g.userId);
        if (!identity) throw new ServiceError("not_found", "That parent has no login.");
        if (identity.staffAssignments.length > 0 || identity.lecturerId) throw new ServiceError("forbidden", "This account is also staff or a lecturer; reset it another way.");
        // The same guardian rule as profile and phone updates: all-branches staff, or staff who manage a branch of one of the parent's
        // children. A parent with no student in a branch can only be reset by an all-branches holder.
        if (!(await guardianInScope(tx, input.actor, input.guardianId))) throw new ServiceError("forbidden", "You may not reset this parent: none of their students is in your branches.");
        await tx.delete(baAccount).where(and(eq(baAccount.userId, g.userId), eq(baAccount.providerId, "credential")));
        // Back to the first-login state, which has no authenticator: an account with one is not open to phone-only entry (and a reset by staff who verified the
        // parent is the same trust as `resetMfa`).
        await tx.delete(baTwoFactor).where(eq(baTwoFactor.userId, g.userId));
        await tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, g.userId));
        await revokeSessionsIn(tx, g.userId);
        await writeAudit(tx, { actor: input.actor, action: "user.password_reset", entityType: "user", entityId: g.userId });
      });
    },

    /**
     * Staff give a student a temporary password (a student has no phone-only first login): a random one, returned once for staff to pass on, never stored in
     * clear. Needs `students.update` on the student. Sets the password if there is none, replaces it if there is, and ends every session and pending second-step
     * challenge of the account (the authenticator, if the student turned one on, stays: the code is still needed). Under the user-row lock, with its audit row.
     * The student is expected to change it at once (`changePassword`); that is not enforced.
     */
    async issueStudentPassword(input: { studentId: string; actor: string }): Promise<{ userId: string; password: string }> {
      await requireStudent(db, input.actor, "students.update", input.studentId);
      const [stu] = await db.select({ userId: student.userId }).from(student).where(eq(student.id, input.studentId));
      if (!stu?.userId) throw new ServiceError("not_found", "This student has no login. Give them one first.");
      // The student's own login must not also be staff, a lecturer or a parent: this is not a way to take over another kind of account.
      return giveTemporaryPassword(input.actor, stu.userId, "This student has no login. Give them one first.", "This account is also staff, a lecturer or a parent; reset it another way.", (identity) => identity.staffAssignments.length === 0 && !identity.lecturerId && !identity.guardianId);
    },

    /**
     * The same for a lecturer, by whoever holds `lecturers.manage` for all branches. Refused for an account that is also other staff, a student or a
     * parent: holding this permission must not be a way into, say, an administrator's account.
     */
    async issueLecturerPassword(input: { lecturerId: string; actor: string }): Promise<{ userId: string; password: string }> {
      await requirePermission(db, input.actor, "lecturers.manage", { branchId: null });
      const [lec] = await db.select({ userId: lecturer.userId }).from(lecturer).where(eq(lecturer.id, input.lecturerId));
      if (!lec?.userId) throw new ServiceError("not_found", "This lecturer has no login. Give them one first.");
      return giveTemporaryPassword(input.actor, lec.userId, "This lecturer has no login. Give them one first.", "This account is also staff, a student or a parent; reset it another way.", (identity) => identity.staffAssignments.every((a) => a.role === "lecturer") && !identity.studentId && !identity.guardianId);
    },

    // ---- second step (authenticator app)

    /**
     * Step 1 of enrolment: the account's password, then a fresh secret, the otpauth link to show as a QR code and the recovery codes. Show the recovery codes
     * only once the code of step 2 has been accepted: they work from then on. Replaces an unconfirmed attempt, never an enabled authenticator.
     */
    async beginMfaEnrollment(input: { token: string; password: string }): Promise<{ secret: string; uri: string; recoveryCodes: string[] }> {
      const { session, principal } = await openSession(input.token);
      if (principal.restriction === "set_password") throw new ServiceError("password_setup_required", "Set a password first.");
      const [u] = await db.select({ on: user.twoFactorEnabled }).from(user).where(eq(user.id, session.userId));
      if (u?.on) throw new ServiceError("forbidden", "Two-step sign-in is already on.");
      await hit(db, `pw:${session.userId}`, PASSWORD_TRIES, now());
      const res = (await auth.api.enableTwoFactor({ body: { password: input.password, issuer: opts.issuer }, headers: await cookieHeader("session", input.token), asResponse: true })) as Response;
      if (!res.ok) {
        const code = await errorCode(res);
        if (code === "INVALID_PASSWORD") throw bad();
        throw new Error(`enrolment failed (${res.status} ${code})`);
      }
      const body = (await res.json()) as { totpURI: string; backupCodes: string[] };
      const secret = new URL(body.totpURI).searchParams.get("secret");
      if (!secret) throw new Error("no secret in the enrolment link");
      await clear(db, `pw:${session.userId}`);
      return { secret, uri: body.totpURI, recoveryCodes: body.backupCodes };
    },

    /**
     * Step 2: the first code from the app turns it on. The session is replaced (the new token comes back) and the account's other sessions end. Audited (J3).
     */
    async confirmMfaEnrollment(input: { token: string; code: string }): Promise<SignedIn> {
      const { session } = await openSession(input.token);
      await hit(db, `code:${session.userId}`, CODE_TRIES, now());
      const [tf] = await db.select({ id: baTwoFactor.id, verified: baTwoFactor.verified }).from(baTwoFactor).where(eq(baTwoFactor.userId, session.userId));
      if (!tf || tf.verified) throw new ServiceError("forbidden", "Start the setup first.");
      // Better Auth turns the authenticator on and replaces the session in its own transaction, which we cannot join. So the other sessions are ended first
      // (a session made before the authenticator existed must not be alive when it turns on), and once more afterwards, with the audit row, in one transaction.
      await db.transaction((tx) => revokeOthers(tx, session.userId, session.id));
      try {
        const res = (await auth.api.verifyTOTP({ body: { code: authenticatorCode(input.code) }, headers: await cookieHeader("session", input.token), asResponse: true })) as Response;
        if (!res.ok) {
          const code = await errorCode(res);
          if (code === "INVALID_CODE") throw new ServiceError("invalid_code", "That code is wrong or expired.");
          throw new Error(`enrolment confirmation failed (${res.status} ${code})`);
        }
        const token = await cookieValue(res, "session");
        if (!token) throw new Error("no session was issued");
        const fresh = await signedIn(token);
        await db.transaction(async (tx) => {
          await revokeOthers(tx, session.userId, fresh.principal.sessionId);
          await writeAudit(tx, { actor: session.userId, action: "user.mfa_enabled", entityType: "user", entityId: session.userId });
          await clear(tx, `code:${session.userId}`);
        });
        return fresh;
      } catch (e) {
        // A wrong code changed nothing. Any other failure may come after Better Auth turned the authenticator on (it flips the flag, then replaces the session,
        // as separate steps), when the old session would pass as verified: leave no session open, also this one, so nothing reaches the portal without the
        // code. The person signs in again, with the code. Best effort: if the storage is down this fails too, and the original error still surfaces.
        if (!(e instanceof ServiceError && e.code === "invalid_code")) {
          await revokeSessionsIn(db, session.userId).catch(() => {});
          // Better Auth marks the secret verified only after the session step; if that never ran, the next sign-in would be refused (its code check requires a
          // verified secret). The flag being on means it accepted the code, so finish what it did not.
          await db
            .transaction(async (tx) => {
              const [u] = await tx.select({ on: user.twoFactorEnabled }).from(user).where(eq(user.id, session.userId));
              // Only the secret of this attempt: a reset and a new enrolment in the meantime made another row, which this must not mark verified.
              if (u?.on) await tx.update(baTwoFactor).set({ verified: true }).where(and(eq(baTwoFactor.id, tf.id), eq(baTwoFactor.userId, session.userId)));
            })
            .catch(() => {});
        }
        throw e;
      }
    },

    /**
     * Finishes sign-in with an authenticator code or a one-time recovery code, for the challenge `signIn` returned. Five wrong codes end a challenge and ten in a
     * row lock the account's second step for 15 minutes (Better Auth's counters).
     */
    async verifyMfa(input: { challenge: string; code: string }): Promise<SignedIn> {
      const headers = await cookieHeader("challenge", input.challenge);
      // When this challenge was issued, read before Better Auth consumes it: the cookie value is the challenge row's identifier, signed ("<identifier>.<signature>").
      const identifier = decodeURIComponent(input.challenge).split(".")[0] ?? "";
      const [issued] = identifier.startsWith("2fa-") ? await db.select({ at: baVerification.createdAt }).from(baVerification).where(eq(baVerification.identifier, identifier)) : [];
      // Six digits, however they are grouped ("123 456"), are an authenticator code; anything else is a recovery code.
      const totpCode = authenticatorCode(input.code);
      const res = (await (/^\d{6}$/.test(totpCode)
        ? auth.api.verifyTOTP({ body: { code: totpCode }, headers, asResponse: true })
        : auth.api.verifyBackupCode({ body: { code: recoveryCode(input.code) }, headers, asResponse: true }))) as Response;
      if (!res.ok) {
        const err = await errorCode(res);
        if (err === "INVALID_CODE" || err === "INVALID_BACKUP_CODE") throw new ServiceError("invalid_code", "That code is wrong or expired.");
        if (err === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE" || err === "ACCOUNT_TEMPORARILY_LOCKED") throw new ServiceError("rate_limited", "Too many attempts. Try again later.");
        if (err === "INVALID_TWO_FACTOR_COOKIE") throw noSession();
        throw new Error(`second step failed (${res.status} ${err})`);
      }
      const out = await sessionFrom(res);
      // Better Auth consumes the challenge and makes the session as separate steps. A password change or reset that commits in between has already ended the
      // sessions it knew of, so this one would outlive it. Under the user-row lock (which those changes hold until they commit), refuse a session whose challenge
      // is older than the account's last credential change, or whose account no longer has a password and an authenticator.
      const stale = await db.transaction(async (tx) => {
        const [u] = await tx.select({ on: user.twoFactorEnabled }).from(user).where(eq(user.id, out.principal.userId)).for("update");
        const cred = await credentialOf(tx, out.principal.userId);
        const old = !u?.on || !cred?.password || (issued !== undefined && cred.updatedAt.getTime() >= issued.at.getTime());
        if (old) await tx.delete(baSession).where(eq(baSession.id, out.principal.sessionId));
        return old;
      });
      if (stale) throw noSession();
      return out;
    },

    /**
     * Lost phone: a root administrator removes another user's authenticator and signs them out; they must enrol a new one at the next
     * sign-in. A root administrator cannot do this to themselves. Audited (J3).
     */
    async resetMfa(input: { userId: string; actor: string }): Promise<void> {
      // Both ids in one spelling first: the database reads upper-case and braced uuids as the same account, a string comparison does not.
      input = { userId: canonicalUuid(input.userId), actor: canonicalUuid(input.actor) };
      if (input.userId === input.actor) throw new ServiceError("forbidden", "Ask another root administrator to reset your two-step sign-in.");
      if (!(await isRootAdmin(db, input.actor))) throw new ServiceError("forbidden", "Only a root administrator can reset two-step sign-in.");
      await db.transaction(async (tx) => {
        const removed = await tx.delete(baTwoFactor).where(eq(baTwoFactor.userId, input.userId)).returning({ id: baTwoFactor.id });
        if (removed.length === 0) throw new ServiceError("not_found", "That user has no two-step sign-in.");
        await tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, input.userId));
        await revokeSessionsIn(tx, input.userId);
        await writeAudit(tx, { actor: input.actor, action: "user.mfa_reset", entityType: "user", entityId: input.userId });
      });
    },

    // ---- guards for the API layer

    /** Throws the right error while the session is half signed in (password to set, authenticator to enrol). */
    assertReady(principal: Principal): void {
      assertReadyPrincipal(principal);
    },

    requirePortal(principal: Principal, portal: keyof Identity["portals"]): void {
      this.assertReady(principal);
      if (!principal.portals[portal]) throw new ServiceError("forbidden", "You cannot use this portal.");
    },

    /** Housekeeping job: deletes expired sessions, expired challenges and old rate-limit counters. Returns how many sessions went. */
    async purgeExpired(): Promise<number> {
      const gone = await db.delete(baSession).where(lt(baSession.expiresAt, now())).returning({ id: baSession.id });
      await db.delete(baVerification).where(lt(baVerification.expiresAt, now()));
      await db.delete(authRateLimit).where(lt(authRateLimit.windowStart, new Date(now().getTime() - 24 * 3_600_000)));
      return gone.length;
    },
  };
}
/** Twelve random characters in three groups, from letters and digits that are not easily mixed up (no 0/O, 1/l/I), e.g. "k7mq-x4tn-9bwe". */
function temporaryPassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const pick = () => alphabet[randomInt(alphabet.length)]!;
  return Array.from({ length: 3 }, () => Array.from({ length: 4 }, pick).join("")).join("-");
}

export type AuthService = ReturnType<typeof createAuthService>;
