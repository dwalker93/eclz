/**
 * The auth service over Better Auth (`createAuthService`): the same scenarios as `auth.test.ts` where the rule is unchanged, and the new two-step flow
 * (challenge instead of a half-open session). Step 4b of docs/better-auth-migration.md; the API does not use it yet.
 *
 * Better Auth checks codes and expiry against the real clock, so authenticator codes here are made for `new Date()`, and an expired session is made by
 * moving its `expires_at` in the table. The injected `clock` only drives what our own code decides (session length, limiter windows).
 */
import { afterAll, describe, spyOn, test } from "bun:test";
import { createAccessControlService, createGuardianService, resolveIdentity } from "@workspace/domain";
import { createBetterAuth, createAuthService, createFirstAdmin, signInKey, totp, type SignInResult } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb();
afterAll(() => close());

// Starts at the real time: Better Auth judges session expiry by the real clock, so a fixed date would turn every session into an expired one once it passes.
let clock = new Date();
const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));
const MIN = 60_000;
const HOUR = 3_600_000;
const sms: { to: string; body: string }[] = [];
const sendSms = async (m: { to: string; body: string }) => void sms.push(m);
const ba = createBetterAuth(db, { secret: "s".repeat(40), baseURL: "http://localhost:3001", secureCookie: false, sendSms, now: () => clock });
const auth = createAuthService(db, ba, { now: () => clock });
const ctx = await ba.$context;
const acl = createAccessControlService(db);
await q(`UPDATE organization SET enabled_modules = '{"parent_portal": true, "lecturer_portal": true}'::jsonb`);

/** The code in the latest message to this number, or none. */
const lastCode = (to: string) => sms.filter((m) => m.to === to).at(-1)?.body.match(/\d{6}/)?.[0];
/** Both halves of a first sign-in. The send limit is cleared first, so a test can sign one number in as often as it needs. */
async function firstIn(phone: string) {
  await q(`DELETE FROM auth_rate_limit WHERE key LIKE 'firstcode:%'`);
  const before = sms.length;
  await auth.requestFirstCode({ phone });
  const code = sms.length > before ? sms.at(-1)!.body.match(/\d{6}/)![0] : "000000";
  return auth.firstLogin({ phone, code });
}

const GOOD = "correct horse battery";
const goodHash = await ctx.password.hash(GOOD);
let n = 0;
async function newUser(opts: { email?: string; username?: string; phone?: string; password?: string | null; status?: string } = {}) {
  const email = opts.email ?? (opts.username ? null : `u${++n}@example.com`);
  const userId = await id(`INSERT INTO "user" (email, username, phone, status) VALUES ($1,$2,$3,$4)`, [email, opts.username ?? null, opts.phone ?? null, opts.status ?? "active"]);
  if (opts.password !== null) {
    await q(`INSERT INTO account (account_id, provider_id, user_id, password) VALUES ($1::text,'credential',$1::uuid,$2)`, [userId, opts.password ? await ctx.password.hash(opts.password) : goodHash]);
    // A sign-in refuses a session if the credential changed since the sign-in began, judged in milliseconds. A person never signs in within the millisecond that
    // their password was set, but a test on an in-memory database can: let the credential be older than the sign-in that follows.
    await new Promise((r) => setTimeout(r, 3));
  }
  return userId;
}
const count = async (sqlText: string, params: unknown[] = []) => Number((await q(sqlText, params))[0]!.c);
const code = (secret: string) => totp(secret, new Date());
/** A six-digit code that no step of the verification window accepts, so a "wrong code" assertion cannot succeed by chance. */
const wrongCode = (secret: string) => {
  const t = Date.now();
  const accepted = new Set([-90, -60, -30, 0, 30, 60, 90].map((s) => totp(secret, new Date(t + s * 1000))));
  for (let i = 0; ; i++) {
    const c = String(i).padStart(6, "0");
    if (!accepted.has(c)) return c;
  }
};
/** The failure must be the injected storage fault (possibly wrapped as the cause of a database error), not some other error. */
async function refusedBy(fault: string, p: Promise<unknown>) {
  const e = (await p.then(() => null, (x: unknown) => x ?? new Error("empty rejection"))) as { message?: string; cause?: { message?: string; cause?: { message?: string } } } | null;
  if (!e) throw new Error("expected the operation to fail");
  const text = [e.message, e.cause?.message, e.cause?.cause?.message].join(" | ");
  eq(text.includes(fault), true, `rejected with the injected fault, got: ${text}`);
}

/** A sign-in that must have given a session. */
async function session(identifier: string, password = GOOD) {
  const r: SignInResult = await auth.signIn({ identifier, password });
  if ("mfaRequired" in r) throw new Error("expected a session but got a challenge");
  return r;
}
/** A sign-in that must have given a challenge. */
async function challenge(identifier: string, password = GOOD) {
  const r: SignInResult = await auth.signIn({ identifier, password });
  if (!("mfaRequired" in r)) throw new Error("expected a challenge but got a session");
  return r.challenge;
}
/** Enrols an authenticator for a signed-in session. Returns the secret, recovery codes and the replacement session. */
async function enrol(s: { token: string }) {
  const begun = await auth.beginMfaEnrollment({ token: s.token, password: GOOD });
  const done = await auth.confirmMfaEnrollment({ token: s.token, code: code(begun.secret) });
  return { secret: begun.secret, recoveryCodes: begun.recoveryCodes, session: done };
}
const staff = async (email: string, roleName = "student_counselor") => {
  const u = await newUser({ email });
  await acl.assignRole({ userId: u, roleName, actor: root });
  return u;
};

const root = await newUser({ email: "root@example.com" });
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });

describe("the code generator used by these tests", () => {
  test("matches the RFC 6238 vector (SHA-1, secret 12345678901234567890, 59 s, last 6 digits)", () => {
    eq(totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", new Date(59_000)), "287082");
    eq(totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", new Date(1_111_111_109_000)), "081804");
  });
});

describe("password sign-in", () => {
  test("works by email, username and phone, with the portals of the user", async () => {
    const byEmail = await newUser({ email: "Ann@Example.com".toLowerCase() });
    await newUser({ username: "Nimal.Perera" });
    const pu = await newUser({ username: "parent-94771239999", phone: "94771239999" });
    await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('P', '94771239999', $1, true)`, [pu]);
    eq((await session("ANN@example.com")).principal.userId, byEmail);
    eq((await session("Nimal.Perera")).principal.restriction, null);
    const p = await session("077 123 9999");
    eq([p.principal.userId, p.principal.portals.parent, p.principal.restriction], [pu, true, null]);
  });

  test("every failure looks the same: wrong password, unknown user, disabled, no password yet", async () => {
    await newUser({ email: "x1@example.com" });
    await newUser({ email: "x2@example.com", status: "disabled" });
    await newUser({ email: "x3@example.com", password: null });
    for (const [identifier, password] of [["x1@example.com", "wrong password!"], ["nobody@example.com", GOOD], ["x2@example.com", GOOD], ["x3@example.com", GOOD], ["", GOOD]] as const) {
      await fails("invalid_credentials", () => auth.signIn({ identifier, password }));
    }
  });

  test("ten failures lock an identifier, an address is limited across identifiers, and success resets the identifier", async () => {
    await newUser({ email: "lim@example.com" });
    for (let i = 0; i < 9; i++) await fails("invalid_credentials", () => auth.signIn({ identifier: "lim@example.com", password: "bad bad bad bad" }));
    await session("lim@example.com");
    for (let i = 0; i < 10; i++) await fails("invalid_credentials", () => auth.signIn({ identifier: "lim@example.com", password: "bad bad bad bad" }));
    await fails("rate_limited", () => auth.signIn({ identifier: "lim@example.com", password: GOOD }));
    advance(16 * MIN);
    await session("lim@example.com");

    for (let i = 0; i < 60; i++) await fails("invalid_credentials", () => auth.signIn({ identifier: `ip${i}@example.com`, password: GOOD, ip: "10.9.9.9" }));
    await fails("rate_limited", () => auth.signIn({ identifier: "lim@example.com", password: GOOD, ip: "10.9.9.9" }));
    advance(16 * MIN);
  }, 60_000);
});

describe("sessions", () => {
  test("staff sessions last 12 hours, others 30 days; using one never extends it; expiry, sign-out and disabling end them", async () => {
    const counselor = await staff("len-staff@example.com");
    const sStaff = await session("len-staff@example.com");
    await enrolAndSignIn("len-staff@example.com", sStaff);
    const other = await newUser({ email: "len-other@example.com" });
    const sOther = await session("len-other@example.com");
    eq(sOther.expiresAt.getTime(), clock.getTime() + 30 * 24 * HOUR, "others 30 days");
    const staffAgain = await signInWithCode("len-staff@example.com");
    eq(staffAgain.expiresAt.getTime(), clock.getTime() + 12 * HOUR, "staff 12 hours");

    // Using a session later does not move its end (the staff session is within the refresh window of Better Auth's default).
    await q(`UPDATE session SET expires_at = now() + interval '12 hours' WHERE id = $1`, [staffAgain.principal.sessionId]);
    const before = String((await q(`SELECT expires_at FROM session WHERE id = $1`, [staffAgain.principal.sessionId]))[0]!.expires_at);
    await auth.authenticate(staffAgain.token);
    await auth.authenticate(staffAgain.token);
    eq(String((await q(`SELECT expires_at FROM session WHERE id = $1`, [staffAgain.principal.sessionId]))[0]!.expires_at), before, "end unchanged");
    eq(counselor.length > 0, true);

    // Expired: Better Auth refuses it and purgeExpired removes it.
    await q(`UPDATE session SET expires_at = now() - interval '1 hour' WHERE id = $1`, [sOther.principal.sessionId]);
    await fails("unauthenticated", () => auth.authenticate(sOther.token));
    eq(await count(`SELECT count(*)::int AS c FROM session WHERE id = $1`, [sOther.principal.sessionId]), 0, "Better Auth removes an expired session it meets");
    const live = await session("len-other@example.com");
    // One that nobody tries to use is removed by purgeExpired.
    const unused = await session("len-other@example.com");
    await q(`UPDATE session SET expires_at = now() - interval '1 hour' WHERE id = $1`, [unused.principal.sessionId]);
    // purgeExpired judges by our clock, which runs ahead of the real one here, so count what is due by that clock.
    const due = await count(`SELECT count(*)::int AS c FROM session WHERE expires_at <= $1`, [clock]);
    eq(due >= 1, true);
    eq(await auth.purgeExpired(), due);
    eq(await count(`SELECT count(*)::int AS c FROM session WHERE id = $1`, [unused.principal.sessionId]), 0, "the unused expired session is gone");
    // The live one is in the future of the real clock but not of ours; keep it alive for the checks below.
    await q(`UPDATE session SET expires_at = $2 WHERE id = $1`, [live.principal.sessionId, new Date(clock.getTime() + 30 * 24 * HOUR)]);
    await auth.authenticate(live.token);

    // Sign-out, sign-out everywhere, a tampered token, no token.
    await auth.signOut(live.token);
    await fails("unauthenticated", () => auth.authenticate(live.token));
    const a = await session("len-other@example.com");
    const b = await session("len-other@example.com");
    await auth.signOutEverywhere(other);
    await fails("unauthenticated", () => auth.authenticate(a.token));
    await fails("unauthenticated", () => auth.authenticate(b.token));
    const c = await session("len-other@example.com");
    await fails("unauthenticated", () => auth.authenticate(c.token.slice(0, -3) + "abc"));
    await fails("unauthenticated", () => auth.authenticate(null));

    // Disabling through the domain ends the sessions and keeps them ended after the account is re-enabled.
    await acl.setUserStatus({ userId: other, status: "disabled", actor: root });
    await fails("unauthenticated", () => auth.authenticate(c.token));
    await fails("invalid_credentials", () => auth.signIn({ identifier: "len-other@example.com", password: GOOD }));
    await acl.setUserStatus({ userId: other, status: "active", actor: root });
    await fails("unauthenticated", () => auth.authenticate(c.token));
    await session("len-other@example.com");
  });

  test("a session of a user who has since been disabled opens nothing, even if it is still in the table", async () => {
    const u = await newUser({ email: "ghost@example.com" });
    const s = await session("ghost@example.com");
    await q(`UPDATE "user" SET status = 'disabled' WHERE id = $1`, [u]);
    eq(await count(`SELECT count(*)::int AS c FROM session WHERE user_id = $1`, [u]), 1, "row still there");
    await fails("unauthenticated", () => auth.authenticate(s.token));
  });
});

/** Enrols the staff session, then keeps the secret for `signInWithCode`. */
const secrets = new Map<string, { secret: string; recoveryCodes: string[] }>();
async function enrolAndSignIn(identifier: string, s: { token: string }) {
  const e = await enrol(s);
  secrets.set(identifier, { secret: e.secret, recoveryCodes: e.recoveryCodes });
  return e;
}
async function signInWithCode(identifier: string) {
  const ch = await challenge(identifier);
  return auth.verifyMfa({ challenge: ch, code: code(secrets.get(identifier)!.secret) });
}

describe("staff second step", () => {
  test("staff must enrol an authenticator, then every sign-in needs a code; recovery codes work once", async () => {
    const u = await staff("counselor@example.com");
    const s = await session("counselor@example.com");
    eq([s.principal.restriction, s.principal.portals.admin], ["mfa_setup", false]);
    await fails("mfa_setup_required", async () => auth.assertReady(s.principal));
    // A session still waiting for enrolment cannot change the password, even with the right current one.
    await fails("mfa_setup_required", () => auth.changePassword({ token: s.token, currentPassword: GOOD, newPassword: "a brand new password" }));
    eq(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'user.password_changed' AND entity_id = $1`, [u]), 0, "nothing changed");

    // Enrolment needs the password; a wrong one is the uniform failure.
    await fails("invalid_credentials", () => auth.beginMfaEnrollment({ token: s.token, password: "not the password" }));
    await fails("forbidden", () => auth.confirmMfaEnrollment({ token: s.token, code: "123456" }));
    const begun = await auth.beginMfaEnrollment({ token: s.token, password: GOOD });
    eq(begun.uri.startsWith("otpauth://totp/"), true);
    eq(begun.uri.includes(`secret=${begun.secret}`), true);
    eq(begun.recoveryCodes.length > 0, true);
    await fails("invalid_code", () => auth.confirmMfaEnrollment({ token: s.token, code: wrongCode(begun.secret) }));
    // A second session, made before the authenticator existed, must not survive the enrolment.
    const stale = await session("counselor@example.com");
    const first = code(begun.secret);
    const done = await auth.confirmMfaEnrollment({ token: s.token, code: `${first.slice(0, 3)} ${first.slice(3)}` });
    eq([done.principal.restriction, done.principal.portals.admin], [null, true]);
    auth.requirePortal(done.principal, "admin");
    await fails("forbidden", async () => auth.requirePortal(done.principal, "parent"));
    await fails("unauthenticated", () => auth.authenticate(s.token));
    await fails("unauthenticated", () => auth.authenticate(stale.token));
    eq((await auth.authenticate(done.token)).restriction, null);
    await fails("forbidden", () => auth.beginMfaEnrollment({ token: done.token, password: GOOD }));
    eq(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'user.mfa_enabled' AND entity_id = $1`, [u]), 1);

    // Every sign-in is now a challenge first, never a session.
    const ch = await challenge("counselor@example.com");
    await fails("invalid_code", () => auth.verifyMfa({ challenge: ch, code: wrongCode(begun.secret) }));
    const ok = await auth.verifyMfa({ challenge: ch, code: code(begun.secret) });
    eq([ok.principal.restriction, ok.principal.portals.admin], [null, true]);
    await fails("unauthenticated", () => auth.verifyMfa({ challenge: ch, code: code(begun.secret) }));

    // A recovery code finishes a sign-in once. Spacing and a missing hyphen are forgiven; case is not (Better Auth compares exactly).
    const code0 = begun.recoveryCodes[0]!;
    await auth.verifyMfa({ challenge: await challenge("counselor@example.com"), code: code0 });
    await fails("unauthenticated", () => auth.verifyMfa({ challenge: "not-a-challenge", code: code0 }));
    await fails("invalid_code", async () => auth.verifyMfa({ challenge: await challenge("counselor@example.com"), code: code0 }));
    await auth.verifyMfa({ challenge: await challenge("counselor@example.com"), code: begun.recoveryCodes[1]! });
    const c2 = begun.recoveryCodes[2]!;
    await auth.verifyMfa({ challenge: await challenge("counselor@example.com"), code: ` ${c2.replace("-", "")} ` });
    const c3 = begun.recoveryCodes[3]!;
    await auth.verifyMfa({ challenge: await challenge("counselor@example.com"), code: c3.replace("-", " ") });
    // The authenticator code may be typed grouped, as apps show it.
    const grouped = code(begun.secret);
    await auth.verifyMfa({ challenge: await challenge("counselor@example.com"), code: `${grouped.slice(0, 3)} ${grouped.slice(3)}` });
  });

  test("five wrong codes end a challenge, even for the right code afterwards", async () => {
    await staff("tries@example.com");
    const s = await session("tries@example.com");
    const e = await enrol(s);
    const ch = await challenge("tries@example.com");
    for (let i = 0; i < 5; i++) await fails("invalid_code", () => auth.verifyMfa({ challenge: ch, code: wrongCode(e.secret) }));
    await fails("rate_limited", () => auth.verifyMfa({ challenge: ch, code: code(e.secret) }));
    // A new sign-in gives a new challenge.
    await auth.verifyMfa({ challenge: await challenge("tries@example.com"), code: code(e.secret) });
  });

  test("a student needs no code until they turn one on", async () => {
    const u = await newUser({ email: "stud@example.com" });
    const stu = await id(`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ('BAU1','S','2012-01-01',$1)`, [u]);
    const s = await session("stud@example.com");
    eq([s.principal.restriction, s.principal.portals.student, s.principal.identity.studentId], [null, true, stu]);
    // They can turn one on; from then on the sign-in is a challenge.
    const e = await enrol(s);
    const ch = await challenge("stud@example.com");
    eq((await auth.verifyMfa({ challenge: ch, code: code(e.secret) })).principal.restriction, null);
  });

  test("only another root administrator can reset someone's second step, and they enrol again", async () => {
    const u = await staff("lost@example.com");
    const s = await session("lost@example.com");
    const e = await enrol(s);
    const other = await newUser({ email: "root2@example.com" });
    await acl.assignRole({ userId: other, roleName: "root_admin", actor: root });
    await fails("forbidden", () => auth.resetMfa({ userId: u, actor: u }));
    const notRoot = await staff("notroot@example.com");
    await fails("forbidden", () => auth.resetMfa({ userId: u, actor: notRoot }));
    await fails("not_found", () => auth.resetMfa({ userId: root, actor: other }));
    await auth.resetMfa({ userId: u, actor: other });
    await fails("unauthenticated", () => auth.authenticate(e.session.token));
    eq(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'user.mfa_reset' AND entity_id = $1`, [u]), 1);
    // Next sign-in is a session again, restricted to enrolment.
    const again = await session("lost@example.com");
    eq(again.principal.restriction, "mfa_setup");
    await enrol(again);
  });
});

describe("parent first login", () => {
  async function newParent(phone: string) {
    const u = await newUser({ username: `parent-${phone}`, phone, password: null });
    await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Parent', $1, $2, true)`, [phone, u]);
    return u;
  }

  test("the phone number opens a restricted session; setting a password completes it", async () => {
    const u = await newParent("94771230001");
    const first = await firstIn("077 123 0001");
    eq([first.principal.userId, first.principal.restriction], [u, "set_password"]);
    eq(Object.values(first.principal.portals), [false, false, false, false]);
    eq(first.expiresAt.getTime(), clock.getTime() + 30 * 24 * HOUR);
    await fails("password_setup_required", async () => auth.assertReady(first.principal));
    await fails("password_setup_required", () => auth.changePassword({ token: first.token, currentPassword: "x", newPassword: GOOD }));
    await fails("password_setup_required", () => auth.beginMfaEnrollment({ token: first.token, password: GOOD }));
    await fails("weak_password", () => auth.setPassword({ token: first.token, newPassword: "short" }));
    await fails("weak_password", () => auth.setPassword({ token: first.token, newPassword: "aaaaaaaaaaaa" }));

    const other = await firstIn("0771230001");
    const done = await auth.setPassword({ token: first.token, newPassword: "my new password 1" });
    eq([done.restriction, done.portals.parent], [null, true]);
    await fails("unauthenticated", () => auth.authenticate(other.token));
    await fails("invalid_code", () => firstIn("0771230001"));
    await fails("forbidden", () => auth.setPassword({ token: first.token, newPassword: "another one 12345" }));
    eq((await session("0771230001", "my new password 1")).principal.restriction, null);
    eq(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'user.password_set' AND entity_id = $1`, [u]), 1);
    eq(await count(`SELECT count(*)::int AS c FROM account WHERE user_id = $1 AND provider_id = 'credential'`, [u]), 1);
  });

  test("first login is refused for unknown numbers, a closed portal, the module off, and staff or lecturers", async () => {
    await fails("invalid_code", () => firstIn("0700000000"));
    await fails("invalid_input", () => firstIn("not a number"));
    const u = await newParent("94771230002");
    await q(`UPDATE guardian SET portal_enabled = false WHERE user_id = $1`, [u]);
    await fails("invalid_code", () => firstIn("0771230002"));
    await q(`UPDATE guardian SET portal_enabled = true WHERE user_id = $1`, [u]);
    await q(`UPDATE organization SET enabled_modules = '{}'::jsonb`);
    await fails("invalid_code", () => firstIn("0771230002"));
    await q(`UPDATE organization SET enabled_modules = '{"parent_portal": true, "lecturer_portal": true}'::jsonb`);
    await firstIn("0771230002");
    await acl.assignRole({ userId: u, roleName: "payment_handler", actor: root });
    await fails("invalid_code", () => firstIn("0771230002"));
  });

  const wrong = (code: string) => (code === "111111" ? "222222" : "111111");
  const codeRows = (userId: string) => count(`SELECT count(*)::int AS c FROM verification WHERE identifier = $1`, [`first-code:${userId}`]);
  const unlimit = () => q(`DELETE FROM auth_rate_limit`);
  /** Asks for a code for a number with no send limit in the way, and reads it from the message. */
  async function askCode(phone: string) {
    await unlimit();
    const before = sms.length;
    await auth.requestFirstCode({ phone });
    eq(sms.length, before + 1, "one message");
    return sms.at(-1)!.body.match(/\d{6}/)![0];
  }

  test("the code goes to the parent's number, is not stored readably, and works once", async () => {
    const u = await newParent("94771230003");
    const code = await askCode("077 123 0003");
    eq(sms.at(-1)!.to, "94771230003");
    const [row] = await q(`SELECT value, expires_at FROM verification WHERE identifier = $1`, [`first-code:${u}`]);
    eq(String(row!.value).includes(code), false);
    eq(new Date(row!.expires_at as string).getTime(), clock.getTime() + 10 * MIN);
    await fails("invalid_code", () => auth.firstLogin({ phone: "0771230003", code: wrong(code) }));
    eq((await auth.firstLogin({ phone: "0771230003", code: ` ${code.slice(0, 3)} ${code.slice(3)}` })).principal.restriction, "set_password");
    await fails("invalid_code", () => auth.firstLogin({ phone: "0771230003", code }));
    eq(await codeRows(u), 0);
  });

  test("two sign-ins racing on one code: only one gets a session", async () => {
    const u = await newParent("94771230005");
    const code = await askCode("0771230005");
    const results = await Promise.allSettled([auth.firstLogin({ phone: "0771230005", code }), auth.firstLogin({ phone: "0771230005", code })]);
    eq(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    eq(await count(`SELECT count(*)::int AS c FROM session WHERE user_id = $1`, [u]), 1);
  });

  test("a code ends after ten minutes, when a newer one is sent, and when the number changes", async () => {
    const u = await newParent("94771230006");
    const old = await askCode("0771230006");
    advance(10 * MIN);
    await fails("invalid_code", () => auth.firstLogin({ phone: "0771230006", code: old }));
    const first = await askCode("0771230006");
    let second = await askCode("0771230006");
    while (second === first) second = await askCode("0771230006");
    eq(await codeRows(u), 1);
    await fails("invalid_code", () => auth.firstLogin({ phone: "0771230006", code: first }));
    await q(`UPDATE "user" SET phone = '94771230007' WHERE id = $1`, [u]);
    await unlimit();
    await fails("invalid_code", () => auth.firstLogin({ phone: "0771230007", code: second }));
    await fails("invalid_code", () => auth.firstLogin({ phone: "0771230006", code: second }));
  });

  test("a code allows five tries, and the fifth may still be right", async () => {
    const u = await newParent("94771230008");
    let code = await askCode("0771230008");
    for (let i = 0; i < 4; i++) await fails("invalid_code", () => auth.firstLogin({ phone: "0771230008", code: wrong(code) }));
    await auth.firstLogin({ phone: "0771230008", code });
    code = await askCode("0771230008");
    for (let i = 0; i < 5; i++) await fails("invalid_code", () => auth.firstLogin({ phone: "0771230008", code: wrong(code) }));
    // The answer stays the same as for any wrong code, and the code is gone.
    await fails("invalid_code", () => auth.firstLogin({ phone: "0771230008", code }));
    eq(await codeRows(u), 0);
  });

  test("sign-in attempts are also limited per number, registered or not", async () => {
    await unlimit();
    for (let i = 0; i < 10; i++) await fails("invalid_code", () => auth.firstLogin({ phone: "0700000001", code: "123456" }));
    await fails("rate_limited", () => auth.firstLogin({ phone: "070 000 0001", code: "123456" }));
    advance(16 * MIN);
    await fails("invalid_code", () => auth.firstLogin({ phone: "0700000001", code: "123456" }));
  });

  test("three codes an hour and five a day for a number, registered or not, and the same answer for both", async () => {
    await newParent("94771230009");
    // The days skipped here would end other tests' sessions, so the clock goes back after.
    const start = clock;
    for (const phone of ["0771230009", "0700000002"]) {
      await unlimit();
      for (let i = 0; i < 3; i++) eq(await auth.requestFirstCode({ phone }), undefined);
      await fails("rate_limited", () => auth.requestFirstCode({ phone }));
      advance(61 * MIN);
      for (let i = 0; i < 2; i++) await auth.requestFirstCode({ phone });
      await fails("rate_limited", () => auth.requestFirstCode({ phone }));
      advance(24 * HOUR);
      await auth.requestFirstCode({ phone });
    }
    await unlimit();
    clock = start;
  });

  test("one address can ask for twenty codes an hour", async () => {
    await unlimit();
    for (let i = 0; i < 20; i++) await auth.requestFirstCode({ phone: `07000001${String(i).padStart(2, "0")}`, ip: "203.0.113.7" });
    await fails("rate_limited", () => auth.requestFirstCode({ phone: "0700000199", ip: "203.0.113.7" }));
    await auth.requestFirstCode({ phone: "0700000199", ip: "203.0.113.8" });
  });

  test("nothing is sent to a number that may not sign in this way, and a bad number is refused", async () => {
    await unlimit();
    const before = sms.length;
    const closed = await newParent("94771230011");
    await q(`UPDATE guardian SET portal_enabled = false WHERE user_id = $1`, [closed]);
    const set = await newUser({ username: "parent-94771230012", phone: "94771230012" });
    await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Parent', '94771230012', $1, true)`, [set]);
    for (const phone of ["0771230011", "0771230012", "0700000003"]) await auth.requestFirstCode({ phone });
    eq(sms.length, before);
    await fails("invalid_input", () => auth.requestFirstCode({ phone: "not a number" }));
  });

  test("without an SMS sender first sign-in is off for every number", async () => {
    await newParent("94771230013");
    const off = createAuthService(db, createBetterAuth(db, { secret: "s".repeat(40), baseURL: "http://localhost:3001", secureCookie: false }));
    await fails("module_disabled", () => off.requestFirstCode({ phone: "0771230013" }));
    await fails("module_disabled", () => off.requestFirstCode({ phone: "0700000004" }));
    await fails("invalid_code", () => off.firstLogin({ phone: "0771230013", code: "000000" }));
  });

  test("switching the sender off also ends codes already sent", async () => {
    await unlimit();
    await newParent("94771230016");
    const code = await askCode("0771230016");
    const off = createAuthService(db, createBetterAuth(db, { secret: "s".repeat(40), baseURL: "http://localhost:3001", secureCookie: false, now: () => clock }));
    await fails("invalid_code", () => off.firstLogin({ phone: "0771230016", code }));
    eq((await auth.firstLogin({ phone: "0771230016", code })).principal.restriction, "set_password");
  });

  test("a failed send looks like any other answer, and no number or code is logged", async () => {
    await unlimit();
    await newParent("94771230014");
    const broken = createAuthService(db, createBetterAuth(db, { secret: "s".repeat(40), baseURL: "http://localhost:3001", secureCookie: false, sendSms: async (m) => { throw new Error(`text.lk refused ${m.to.replace(/(..)/g, "$1 ")}: ${m.body}`); } }));
    const log = spyOn(console, "error").mockImplementation(() => {});
    try {
      eq(await broken.requestFirstCode({ phone: "0771230014" }), undefined);
      const line = log.mock.calls.flat().join(" ");
      eq([line.includes("first sign-in code was not sent"), /\d/.test(line), line.includes("text.lk")], [true, false, false]);
    } finally {
      log.mockRestore();
    }
  });

  test("with `defer` the answer does not wait for the send", async () => {
    await unlimit();
    await newParent("94771230015");
    const later: (() => Promise<void>)[] = [];
    const sent: string[] = [];
    const d = createAuthService(db, createBetterAuth(db, { secret: "s".repeat(40), baseURL: "http://localhost:3001", secureCookie: false, sendSms: async (m) => void sent.push(m.to), defer: (w) => void later.push(w) }));
    await d.requestFirstCode({ phone: "0771230015" });
    eq([sent.length, later.length], [0, 1]);
    await later[0]!();
    eq(sent, ["94771230015"]);
  });

  test("a first login that loses to setPassword issues no session", async () => {
    await newParent("94771230004");
    const first = await firstIn("0771230004");
    await q(`DELETE FROM auth_rate_limit`);
    await auth.requestFirstCode({ phone: "0771230004" });
    const code = lastCode("94771230004")!;
    // Both arrive together: the first-login lookup ran before the password existed, the lock decides.
    const [a, b] = await Promise.allSettled([auth.setPassword({ token: first.token, newPassword: "winner password 1" }), auth.firstLogin({ phone: "0771230004", code })]);
    eq(a.status, "fulfilled");
    if (b.status === "fulfilled") {
      // It won the lock before setPassword: its session must have been ended by setPassword (every other session of the account).
      await fails("unauthenticated", () => auth.authenticate(b.value.token));
    }
  });
});

describe("changing and resetting passwords", () => {
  test("change needs the current password, ends other sessions and is audited", async () => {
    const u = await newUser({ email: "chg@example.com" });
    const a = await session("chg@example.com");
    const b = await session("chg@example.com");
    await fails("invalid_credentials", () => auth.changePassword({ token: a.token, currentPassword: "not the password", newPassword: "a brand new password" }));
    await fails("weak_password", () => auth.changePassword({ token: a.token, currentPassword: GOOD, newPassword: "short" }));
    await auth.changePassword({ token: a.token, currentPassword: GOOD, newPassword: "a brand new password" });
    await auth.authenticate(a.token);
    await fails("unauthenticated", () => auth.authenticate(b.token));
    await fails("invalid_credentials", () => auth.signIn({ identifier: "chg@example.com", password: GOOD }));
    await session("chg@example.com", "a brand new password");
    eq(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'user.password_changed' AND entity_id = $1`, [u]), 1);
  });

  test("two password changes on the same old password: only one wins", async () => {
    await newUser({ email: "race@example.com" });
    // The same session twice, so nothing but the re-check of the password can stop the second one.
    const a = await session("race@example.com");
    const r = await Promise.allSettled([
      auth.changePassword({ token: a.token, currentPassword: GOOD, newPassword: "first new password" }),
      auth.changePassword({ token: a.token, currentPassword: GOOD, newPassword: "second new password" }),
    ]);
    eq(r.filter((x) => x.status === "fulfilled").length, 1);
  });

  test("a session that expires while a password change is running cannot commit it", async () => {
    await newUser({ email: "exp@example.com" });
    const s = await session("exp@example.com");
    const u = String((await q(`SELECT id FROM "user" WHERE email = 'exp@example.com'`))[0]!.id);
    // The session is opened and found valid before the current password is checked; expire it exactly at that check, so it has ended by the time the transaction looks again.
    const verify = ctx.password.verify;
    const spy = spyOn(ctx.password, "verify").mockImplementation(async (arg) => {
      await q(`UPDATE session SET expires_at = now() - interval '1 minute' WHERE id = $1`, [s.principal.sessionId]);
      return verify(arg);
    });
    try {
      await fails("unauthenticated", () => auth.changePassword({ token: s.token, currentPassword: GOOD, newPassword: "a brand new password" }));
      eq(spy.mock.calls.length, 1, "the expiry was applied at the password check");
    } finally {
      spy.mockRestore();
    }
    eq(await count(`SELECT count(*)::int AS c FROM account WHERE user_id = $1 AND password = $2`, [u, goodHash]), 1, "old password kept");
    eq(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'user.password_changed' AND entity_id = $1`, [u]), 0, "no audit row");
    await q(`DELETE FROM session WHERE id = $1`, [s.principal.sessionId]); // an expired row nobody met; keep it out of the purge counts below
  });

  test("staff with guardians.manage can reset a parent, who then signs in with the phone again", async () => {
    const pu = await newUser({ username: "parent-94771230010", phone: "94771230010" });
    const g = await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Forgetful', '94771230010', $1, true)`, [pu]);
    const s = await session("0771230010");
    const counselor = await newUser();
    const mainBranch = String((await q(`SELECT id FROM branch ORDER BY created_at, id LIMIT 1`))[0]!.id);
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: mainBranch, actor: root });
    const stu = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('BAK1','Kid','2014-01-01')`);
    await q(`INSERT INTO student_guardian (student_id, guardian_id) VALUES ($1,$2)`, [stu, g]);
    await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`, [stu, mainBranch]);
    const nobody = await newUser();
    await fails("forbidden", () => auth.resetParentPassword({ guardianId: g, actor: nobody }));
    await auth.resetParentPassword({ guardianId: g, actor: counselor });
    await fails("unauthenticated", () => auth.authenticate(s.token));
    await fails("invalid_credentials", () => auth.signIn({ identifier: "0771230010", password: GOOD }));
    eq((await firstIn("0771230010")).principal.restriction, "set_password");
    eq(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'user.password_reset' AND entity_id = $1`, [pu]), 1);
    const noLogin = await id(`INSERT INTO guardian (full_name, phone) VALUES ('No login','0770000000')`);
    await fails("not_found", () => auth.resetParentPassword({ guardianId: noLogin, actor: counselor }));
  });

  test("a parent who is also staff cannot be reset into phone-only entry", async () => {
    const u = await newUser({ email: "both@example.com", phone: "94771230011" });
    const g = await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Both', '94771230011', $1, true)`, [u]);
    await acl.assignRole({ userId: u, roleName: "payment_handler", actor: root });
    await fails("forbidden", () => auth.resetParentPassword({ guardianId: g, actor: root }));
    eq((await resolveIdentity(db, u))!.needsPasswordSetup, false);
  });
});

describe("housekeeping", () => {
  test("purgeExpired removes expired sessions and challenges, and keeps live ones", async () => {
    await newUser({ email: "purge@example.com" });
    const keep = await session("purge@example.com");
    const old = await session("purge@example.com");
    await q(`UPDATE session SET expires_at = now() - interval '1 day' WHERE id = $1`, [old.principal.sessionId]);
    await q(`INSERT INTO verification (identifier, value, expires_at) VALUES ('stale', 'x', now() - interval '1 day')`);
    eq(await auth.purgeExpired(), 1);
    eq(await count(`SELECT count(*)::int AS c FROM verification WHERE identifier = 'stale'`), 0);
    await auth.authenticate(keep.token);
  });
});

const breakDeletes = () =>
  q(`CREATE FUNCTION no_session_delete() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'session delete refused'; END $$ LANGUAGE plpgsql`).then(() =>
    q(`CREATE TRIGGER no_session_delete BEFORE DELETE ON session FOR EACH ROW EXECUTE FUNCTION no_session_delete()`),
  );
const fixDeletes = async () => {
  await q(`DROP TRIGGER no_session_delete ON session`);
  await q(`DROP FUNCTION no_session_delete()`);
};

describe("numeric usernames and canonical throttling", () => {
  test("a numeric username signs in, even beside a phone account with the same digits", async () => {
    const byName = await newUser({ username: "123456789" });
    eq((await session("123456789")).principal.userId, byName, "numeric username");
    const byPhone = await newUser({ username: "parent-94123456789", phone: "94123456789", password: "another long passphrase" });
    eq((await session("123456789")).principal.userId, byName, "username still works");
    eq((await session("123456789", "another long passphrase")).principal.userId, byPhone, "phone account too");
    await fails("invalid_credentials", () => auth.signIn({ identifier: "123456789", password: "not either of them!!" }));
  });

  test("failure counts are per account: a sign-in to one account does not reset the other account the same identifier names", async () => {
    const mine = await newUser({ username: "143456789" });
    const victim = await newUser({ username: "parent-94143456789", phone: "94143456789", password: "victim long passphrase" });
    const failures = async (userId: string) => (await q(`SELECT count FROM auth_rate_limit WHERE key = $1`, [`signin:acct:${userId}`]))[0]?.count ?? null;
    for (let i = 0; i < 3; i++) await fails("invalid_credentials", () => auth.signIn({ identifier: "143456789", password: "wrong password!!" }));
    eq([await failures(victim), await failures(mine)], [3, 3]);
    // The owner of the numeric username signs in: that account's count goes, the phone account's keeps counting (it was tried first and failed).
    eq((await session("143456789")).principal.userId, mine);
    eq([await failures(victim), await failures(mine)], [4, null]);
    // The shared identifier counter was not cleared either, because the identifier names two accounts.
    eq(Number((await q(`SELECT count FROM auth_rate_limit WHERE key = $1`, [signInKey("143456789")]))[0]!.count) > 0, true);
    // The phone account's owner still signs in and its count goes.
    eq((await session("143456789", "victim long passphrase")).principal.userId, victim);
    eq([await failures(victim), await failures(mine)], [null, null]);
  });

  test("a locked account is skipped, so it cannot stop the other account's owner, and wrong guesses report rate_limited", async () => {
    const mine = await newUser({ username: "153456789" });
    const victim = await newUser({ username: "parent-94153456789", phone: "94153456789", password: "victim long passphrase" });
    await q(`INSERT INTO auth_rate_limit (key, count, window_start) VALUES ($1, 10, $2)`, [`signin:acct:${victim}`, clock]);
    eq((await session("153456789")).principal.userId, mine);
    await fails("rate_limited", () => auth.signIn({ identifier: "153456789", password: "victim long passphrase" }));
  });

  test("one account has one failure budget across its email, username and phone", async () => {
    await newUser({ email: "budget@example.com", username: "budget-user", phone: "94771239811" });
    const wrong = (identifier: string) => auth.signIn({ identifier, password: "wrong password!!" });
    for (let i = 0; i < 4; i++) await fails("invalid_credentials", () => wrong("budget@example.com"));
    for (let i = 0; i < 4; i++) await fails("invalid_credentials", () => wrong("budget-user"));
    await fails("invalid_credentials", () => wrong("0771239811"));
    await fails("invalid_credentials", () => wrong("0771239811"));
    await fails("rate_limited", () => wrong("0771239811"));
    await fails("rate_limited", () => auth.signIn({ identifier: "budget@example.com", password: GOOD }));
  });

  test("phone spellings share one counter; usernames keep their case", async () => {
    eq(signInKey("0771239999"), signInKey(" 077 123 9999 "), "spacing");
    eq(signInKey("+94 77 123 9999"), signInKey("0771239999"), "international");
    eq(signInKey("A@Example.com"), signInKey("a@example.com"), "email case");
    eq(signInKey("Bob") === signInKey("bob"), false, "username case");
    await newUser({ username: "parent-94771239998", phone: "94771239998" });
    for (let i = 0; i < 5; i++) await fails("invalid_credentials", () => auth.signIn({ identifier: "0771239998", password: "wrong password!!" }));
    for (let i = 0; i < 5; i++) await fails("invalid_credentials", () => auth.signIn({ identifier: "077 123 9998", password: "wrong password!!" }));
    await fails("rate_limited", () => auth.signIn({ identifier: "+94771239998", password: GOOD }));
  });

  test("a failed sign-in costs the same number of password checks whatever the identifier matched", async () => {
    await newUser({ email: "work1@example.com" });
    await newUser({ username: "999111222" });
    await newUser({ username: "parent-94999111222", phone: "94999111222", password: "another long passphrase" });
    const spy = spyOn(ctx.password, "verify");
    const checks = async (identifier: string) => {
      spy.mockClear();
      await fails("invalid_credentials", () => auth.signIn({ identifier, password: "wrong password!!" }));
      return spy.mock.calls.length;
    };
    try {
      eq(await checks("work1@example.com"), 1, "an account");
      eq(await checks("nobody-here@example.com"), 1, "no account");
      eq(await checks("0700000001"), 2, "a phone number that names no account");
      eq(await checks("999111222"), 2, "a phone-looking identifier that names two accounts");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("credential changes commit with their side effects", () => {
  test("changePassword: a failed session cleanup rolls back the password and audit row", async () => {
    const u = await newUser({ email: "atomic1@example.com" });
    const a = await session("atomic1@example.com");
    const b = await session("atomic1@example.com");
    await breakDeletes();
    try {
      await refusedBy("session delete refused", auth.changePassword({ token: a.token, currentPassword: GOOD, newPassword: "a brand new password" }));
    } finally {
      await fixDeletes();
    }
    eq(await count(`SELECT count(*)::int AS c FROM account WHERE user_id = $1 AND password = $2`, [u, goodHash]), 1, "old password kept");
    eq(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'user.password_changed' AND entity_id = $1`, [u]), 0, "no audit row");
    await auth.authenticate(b.token);
  });

  test("setPassword: a failed session cleanup leaves the account without a password and the other session intact", async () => {
    const u = await newUser({ username: "parent-94771230102", phone: "94771230102", password: null });
    await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('P', '94771230102', $1, true)`, [u]);
    const one = await firstIn("0771230102");
    const two = await firstIn("0771230102");
    await breakDeletes();
    try {
      await refusedBy("session delete refused", auth.setPassword({ token: one.token, newPassword: "my new password 1" }));
    } finally {
      await fixDeletes();
    }
    eq(await count(`SELECT count(*)::int AS c FROM account WHERE user_id = $1 AND provider_id = 'credential'`, [u]), 0, "no password stored");
    eq(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'user.password_set' AND entity_id = $1`, [u]), 0, "no audit row");
    eq((await auth.authenticate(two.token)).restriction, "set_password");
  });
});

describe("parent password reset is scoped to branches", () => {
  let kids = 0;
  async function parent(phone: string) {
    const u = await newUser({ username: `parent-${phone}`, phone });
    const g = await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Parent', $1, $2, true)`, [phone, u]);
    return { u, g };
  }
  async function childOf(guardianId: string, branches: string[]) {
    const stu = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,'Kid','2014-01-01')`, [`BSC${++kids}`]);
    await q(`INSERT INTO student_guardian (student_id, guardian_id) VALUES ($1,$2)`, [stu, guardianId]);
    for (const [i, b] of branches.entries()) await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,$3)`, [stu, b, i === 0]);
  }
  const hasPassword = async (userId: string) => count(`SELECT count(*)::int AS c FROM account WHERE user_id = $1 AND provider_id = 'credential'`, [userId]);

  test("a branch of one of the children is enough, a parent with no student in a branch needs an all-branches holder", async () => {
    const main = String((await q(`SELECT id FROM branch ORDER BY created_at, id LIMIT 1`))[0]!.id);
    const other = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy2')`);
    const local = await newUser();
    await acl.assignRole({ userId: local, roleName: "student_counselor", branchId: main, actor: root });
    const inMain = await parent("94771230201");
    await childOf(inMain.g, [main]);
    const inOther = await parent("94771230202");
    await childOf(inOther.g, [other]);
    const both = await parent("94771230203");
    await childOf(both.g, [main]);
    await childOf(both.g, [other]);
    const noKids = await parent("94771230204");
    const noBranch = await parent("94771230205");
    await childOf(noBranch.g, []);
    const sess = await session("0771230202");

    await fails("forbidden", () => auth.resetParentPassword({ guardianId: inOther.g, actor: local }));
    await fails("forbidden", () => auth.resetParentPassword({ guardianId: noKids.g, actor: local }));
    await fails("forbidden", () => auth.resetParentPassword({ guardianId: noBranch.g, actor: local }));
    eq(await hasPassword(inOther.u), 1, "password kept");
    await auth.authenticate(sess.token);

    await auth.resetParentPassword({ guardianId: inMain.g, actor: local });
    eq(await hasPassword(inMain.u), 0, "cleared");
    await auth.resetParentPassword({ guardianId: inOther.g, actor: root });
    await fails("unauthenticated", () => auth.authenticate(sess.token));
    await auth.resetParentPassword({ guardianId: noKids.g, actor: root });
    await auth.resetParentPassword({ guardianId: both.g, actor: local });
    await fails("forbidden", () => auth.resetParentPassword({ guardianId: inOther.g, actor: local }));
  });

  test("the reset follows the guardian service's scope rule exactly", async () => {
    const main = String((await q(`SELECT id FROM branch ORDER BY created_at, id LIMIT 1`))[0]!.id);
    const other = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Galle2')`);
    const local = await newUser();
    await acl.assignRole({ userId: local, roleName: "student_counselor", branchId: other, actor: root });
    const p = await parent("94771230211");
    await childOf(p.g, [main, other]);
    // Whatever the guardian service lets the actor edit, the reset allows, and the reverse.
    await createGuardianService(db).update({ guardianId: p.g, actor: local, fullName: "Scoped Parent" });
    await auth.resetParentPassword({ guardianId: p.g, actor: local });
    eq(await hasPassword(p.u), 0);
  });
});


describe("username lengths", () => {
  test("usernames of 1 to 200 characters sign in; longer ones fail like any wrong identifier", async () => {
    const one = await newUser({ username: "x" });
    const long = "u".repeat(200);
    const max = await newUser({ username: long });
    eq((await session("x")).principal.userId, one, "one character");
    eq((await session(long)).principal.userId, max, "200 characters");
    await fails("invalid_credentials", () => auth.signIn({ identifier: "u".repeat(201), password: GOOD }));
    await fails("invalid_credentials", () => auth.signIn({ identifier: "   ", password: GOOD }));
  });
});

describe("signing out", () => {
  test("is repeatable, accepts a token that was never valid, and ends the session", async () => {
    await newUser({ email: "out1@example.com" });
    const s = await session("out1@example.com");
    await auth.signOut(s.token);
    await fails("unauthenticated", () => auth.authenticate(s.token));
    await auth.signOut(s.token); // already gone
    await auth.signOut("not-a-token");
    await auth.signOut("");
  });

  test("a failure of the storage is not swallowed, and the session stays valid", async () => {
    await newUser({ email: "out2@example.com" });
    const s = await session("out2@example.com");
    await breakDeletes();
    try {
      await refusedBy("session delete refused", auth.signOut(s.token));
    } finally {
      await fixDeletes();
    }
    await auth.authenticate(s.token);
    await auth.signOut(s.token);
    await fails("unauthenticated", () => auth.authenticate(s.token));
  });
});

describe("a password change ends pending second-step challenges", () => {
  test("a challenge made before the change cannot finish a sign-in; one made after can", async () => {
    await staff("chal@example.com");
    const first = await session("chal@example.com");
    const e = await enrol(first);
    secrets.set("chal@example.com", { secret: e.secret, recoveryCodes: e.recoveryCodes });
    const inside = await signInWithCode("chal@example.com");
    const before = await challenge("chal@example.com");
    await auth.changePassword({ token: inside.token, currentPassword: GOOD, newPassword: "a brand new password" });
    await fails("unauthenticated", () => auth.verifyMfa({ challenge: before, code: code(e.secret) }));
    eq(await count(`SELECT count(*)::int AS c FROM verification WHERE identifier LIKE '2fa-%' AND value = (SELECT id::text FROM "user" WHERE email = 'chal@example.com')`), 0, "no challenge rows left");
    const after = await challenge("chal@example.com", "a brand new password");
    eq((await auth.verifyMfa({ challenge: after, code: code(e.secret) })).principal.restriction, null);
  });
});

describe("staff issue a student a temporary password", () => {
  let kid = 0;
  async function studentWithLogin(branchId?: string) {
    const u = await newUser({ email: `stud-tmp${++kid}@example.com`, password: null });
    const sid = await id(`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ($1,'Temp Student','2005-01-01',$2)`, [`TMP${kid}`, u]);
    if (branchId) await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`, [sid, branchId]);
    return { u, sid, email: `stud-tmp${kid}@example.com` };
  }

  test("the student can sign in with it; a new one replaces the old and ends their sessions; it is audited and the actor must manage the student", async () => {
    const main = String((await q(`SELECT id FROM branch ORDER BY created_at, id LIMIT 1`))[0]!.id);
    const other = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Temp2')`);
    const counselor = await newUser();
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: main, actor: root });
    const s = await studentWithLogin(main);
    await fails("invalid_credentials", () => auth.signIn({ identifier: s.email, password: GOOD }));
    const first = await auth.issueStudentPassword({ studentId: s.sid, actor: counselor });
    eq(/^[a-z2-9]{4}(-[a-z2-9]{4}){2}$/.test(first.password), true, "readable random password");
    const signed = await session(s.email, first.password);
    eq([signed.principal.restriction, signed.principal.portals.student], [null, true]);
    const second = await auth.issueStudentPassword({ studentId: s.sid, actor: root });
    eq(second.password === first.password, false);
    await fails("unauthenticated", () => auth.authenticate(signed.token));
    await fails("invalid_credentials", () => auth.signIn({ identifier: s.email, password: first.password }));
    await session(s.email, second.password);
    eq(await count(`SELECT count(*)::int AS c FROM account WHERE user_id = $1 AND provider_id = 'credential'`, [s.u]), 1, "one credential account");
    eq(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'user.temporary_password_issued' AND entity_id = $1`, [s.u]), 2);
    const stored = String((await q(`SELECT password FROM account WHERE user_id = $1`, [s.u]))[0]!.password);
    eq(stored.includes(second.password), false, "never stored in clear");

    const away = await studentWithLogin(other);
    await fails("forbidden", () => auth.issueStudentPassword({ studentId: away.sid, actor: counselor }));
    eq(await count(`SELECT count(*)::int AS c FROM account WHERE user_id = $1`, [away.u]), 0, "nothing changed");
    const nobody = await newUser();
    await fails("forbidden", () => auth.issueStudentPassword({ studentId: s.sid, actor: nobody }));
  });

  test("refused for a student with no login, a disabled login, or an account that is also a parent or staff", async () => {
    const noLogin = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('TMPN','No Login','2005-01-01')`);
    await fails("not_found", () => auth.issueStudentPassword({ studentId: noLogin, actor: root }));
    const off = await studentWithLogin();
    await q(`UPDATE "user" SET status = 'disabled' WHERE id = $1`, [off.u]);
    await fails("forbidden", () => auth.issueStudentPassword({ studentId: off.sid, actor: root }));
    const both = await studentWithLogin();
    await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Also Parent', '94771239877', $1, true)`, [both.u]);
    await fails("forbidden", () => auth.issueStudentPassword({ studentId: both.sid, actor: root }));
    eq(await count(`SELECT count(*)::int AS c FROM account WHERE user_id = ANY($1)`, [[off.u, both.u]]), 0, "no credential created");
  });

  test("a student with an authenticator still needs the code after a new password", async () => {
    const s = await studentWithLogin();
    const first = await auth.issueStudentPassword({ studentId: s.sid, actor: root });
    const enrolled = await auth.signIn({ identifier: s.email, password: first.password });
    if ("mfaRequired" in enrolled) throw new Error("no authenticator yet");
    const begun = await auth.beginMfaEnrollment({ token: enrolled.token, password: first.password });
    await auth.confirmMfaEnrollment({ token: enrolled.token, code: code(begun.secret) });
    const again = await auth.issueStudentPassword({ studentId: s.sid, actor: root });
    const ch = await challenge(s.email, again.password);
    eq((await auth.verifyMfa({ challenge: ch, code: code(begun.secret) })).principal.restriction, null);
  });
});

describe("a challenge older than a credential change", () => {
  test("a sign-in finishing just after a password change gets no session, and the owner can sign in again", async () => {
    await staff("late@example.com");
    const first = await session("late@example.com");
    const e = await enrol(first);
    secrets.set("late@example.com", { secret: e.secret, recoveryCodes: e.recoveryCodes });
    const inside = await signInWithCode("late@example.com");
    const old = await challenge("late@example.com");
    // Better Auth has consumed the challenge and checked the code; the change commits before it makes the session.
    const make = ctx.internalAdapter.createSession.bind(ctx.internalAdapter);
    let changed = false;
    const spy = spyOn(ctx.internalAdapter, "createSession").mockImplementation(async (...args: Parameters<typeof make>) => {
      if (!changed) {
        changed = true;
        await auth.changePassword({ token: inside.token, currentPassword: GOOD, newPassword: "a brand new password" });
      }
      return make(...args);
    });
    try {
      await fails("unauthenticated", () => auth.verifyMfa({ challenge: old, code: code(e.secret) }));
      eq(changed, true, "the change ran between the code check and the session");
    } finally {
      spy.mockRestore();
    }
    const u = String((await q(`SELECT id FROM "user" WHERE email = 'late@example.com'`))[0]!.id);
    eq(await count(`SELECT count(*)::int AS c FROM session WHERE user_id = $1`, [u]), 1, "only the session that made the change is left");
    const fresh = await challenge("late@example.com", "a brand new password");
    eq((await auth.verifyMfa({ challenge: fresh, code: code(e.secret) })).principal.restriction, null);
  });
});

describe("a password sign-in older than a credential change", () => {
  /** Runs `change` after Better Auth accepted the password and before it makes the session: the instant a reset can slip into. */
  async function between<T>(change: () => Promise<unknown>, signIn: () => Promise<T>) {
    const make = ctx.internalAdapter.createSession.bind(ctx.internalAdapter);
    let changed = false;
    const spy = spyOn(ctx.internalAdapter, "createSession").mockImplementation(async (...args: Parameters<typeof make>) => {
      if (!changed) {
        changed = true;
        await change();
      }
      return make(...args);
    });
    try {
      return await signIn();
    } finally {
      spy.mockRestore();
      eq(changed, true, "the change ran between the password check and the session");
    }
  }

  test("a temporary password issued in between: the old password gets no session, the new one signs in", async () => {
    const u = await newUser({ email: "race-temp@example.com" });
    const sid = await id(`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ('RACE1','Race Student','2005-01-01',$1)`, [u]);
    let fresh = "";
    await between(
      async () => (fresh = (await auth.issueStudentPassword({ studentId: sid, actor: root })).password),
      () => fails("invalid_credentials", () => auth.signIn({ identifier: "race-temp@example.com", password: GOOD })),
    );
    eq(await count(`SELECT count(*)::int AS c FROM session WHERE user_id = $1`, [u]), 0, "no session from the replaced password");
    eq((await session("race-temp@example.com", fresh)).principal.restriction, null);
  });

  test("a parent reset in between: no session is left from a password that was cleared", async () => {
    const pu = await newUser({ username: "parent-94771230077", phone: "94771230077" });
    const g = await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Racing Parent', '94771230077', $1, true)`, [pu]);
    await between(
      () => auth.resetParentPassword({ guardianId: g, actor: root }),
      () => fails("invalid_credentials", () => auth.signIn({ identifier: "0771230077", password: GOOD })),
    );
    eq(await count(`SELECT count(*)::int AS c FROM session WHERE user_id = $1`, [pu]), 0, "no session");
    eq((await firstIn("0771230077")).principal.restriction, "set_password");
  });

  test("a change that finished before the sign-in began does not get in its way", async () => {
    const u = await newUser({ email: "race-before@example.com" });
    await q(`UPDATE account SET updated_at = now() WHERE user_id = $1`, [u]);
    await new Promise((r) => setTimeout(r, 5));
    eq((await session("race-before@example.com")).principal.restriction, null);
  });
});

describe("a parent with an authenticator", () => {
  const mk = async (phone: string) => {
    const u = await newUser({ username: `parent-${phone}`, phone });
    await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Enrolled', $1, $2, true)`, [phone, u]);
    return u;
  };

  test("phone-only first login is closed to an account that has an authenticator, even without a password", async () => {
    const u = await mk("94771230301");
    await q(`DELETE FROM account WHERE user_id = $1`, [u]);
    await q(`UPDATE "user" SET two_factor_enabled = true WHERE id = $1`, [u]);
    await fails("invalid_code", () => firstIn("0771230301"));
  });

  test("a reset returns the account to the first-login state: password and authenticator both go, nothing stays signed in", async () => {
    const u = await mk("94771230302");
    const s = await session("0771230302");
    const e = await enrol(s);
    const stale = await challenge("0771230302");
    const g = String((await q(`SELECT id FROM guardian WHERE user_id = $1`, [u]))[0]!.id);
    await auth.resetParentPassword({ guardianId: g, actor: root });
    await fails("unauthenticated", () => auth.authenticate(e.session.token));
    await fails("unauthenticated", () => auth.verifyMfa({ challenge: stale, code: code(e.secret) }));
    eq(await count(`SELECT count(*)::int AS c FROM two_factor WHERE user_id = $1`, [u]), 0, "authenticator gone");
    eq((await q(`SELECT two_factor_enabled FROM "user" WHERE id = $1`, [u]))[0]!.two_factor_enabled, false);
    const again = await firstIn("0771230302");
    eq(again.principal.restriction, "set_password");
    const done = await auth.setPassword({ token: again.token, newPassword: "a brand new password" });
    eq(done.restriction, null, "ordinary parent again");
  });
});

describe("turning the authenticator on", () => {
  const breakAudit = () =>
    q(`CREATE FUNCTION no_mfa_audit() RETURNS trigger AS $$ BEGIN IF NEW.action = 'user.mfa_enabled' THEN RAISE EXCEPTION 'audit refused'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`).then(() =>
      q(`CREATE TRIGGER no_mfa_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION no_mfa_audit()`),
    );
  const fixAudit = async () => {
    await q(`DROP TRIGGER no_mfa_audit ON audit_log`);
    await q(`DROP FUNCTION no_mfa_audit()`);
  };

  test("other sessions are already gone when the code is checked, even if the code is wrong", async () => {
    await staff("pre@example.com");
    const a = await session("pre@example.com");
    const stale = await session("pre@example.com");
    const pb = await auth.beginMfaEnrollment({ token: a.token, password: GOOD });
    await fails("invalid_code", () => auth.confirmMfaEnrollment({ token: a.token, code: wrongCode(pb.secret) }));
    await fails("unauthenticated", () => auth.authenticate(stale.token));
    await auth.authenticate(a.token);
  });

  test("if the rest of the transition does not commit, no session is left open and the person signs in again with the code", async () => {
    const u = await staff("gap@example.com");
    const a = await session("gap@example.com");
    const begun = await auth.beginMfaEnrollment({ token: a.token, password: GOOD });
    await breakAudit();
    try {
      let threw = false;
      await auth.confirmMfaEnrollment({ token: a.token, code: code(begun.secret) }).catch(() => (threw = true));
      eq(threw, true, "confirmation failed");
    } finally {
      await fixAudit();
    }
    eq(await count(`SELECT count(*)::int AS c FROM session WHERE user_id = $1`, [u]), 0, "no session left");
    eq((await q(`SELECT two_factor_enabled FROM "user" WHERE id = $1`, [u]))[0]!.two_factor_enabled, true, "authenticator is on");
    const ch = await challenge("gap@example.com");
    eq((await auth.verifyMfa({ challenge: ch, code: code(begun.secret) })).principal.restriction, null);
  });
});

describe("a failure after the authenticator was turned on", () => {
  test("the old session is not left open as if verified; the person signs in again with the code", async () => {
    const u = await staff("flip@example.com");
    const a = await session("flip@example.com");
    const begun = await auth.beginMfaEnrollment({ token: a.token, password: GOOD });
    // Better Auth turns the flag on, then makes the replacement session; refuse that insert for this user once the flag is on.
    await q(`CREATE FUNCTION no_session_after_flip() RETURNS trigger AS $$ BEGIN IF (SELECT two_factor_enabled FROM "user" WHERE id = NEW.user_id) THEN RAISE EXCEPTION 'session insert refused'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await q(`CREATE TRIGGER no_session_after_flip BEFORE INSERT ON session FOR EACH ROW EXECUTE FUNCTION no_session_after_flip()`);
    try {
      let threw = false;
      await auth.confirmMfaEnrollment({ token: a.token, code: code(begun.secret) }).catch(() => (threw = true));
      eq(threw, true, "confirmation failed");
      eq((await q(`SELECT two_factor_enabled FROM "user" WHERE id = $1`, [u]))[0]!.two_factor_enabled, true, "the flag did turn on");
      await fails("unauthenticated", () => auth.authenticate(a.token));
      eq(await count(`SELECT count(*)::int AS c FROM session WHERE user_id = $1`, [u]), 0, "no session left");
    } finally {
      await q(`DROP TRIGGER no_session_after_flip ON session`);
      await q(`DROP FUNCTION no_session_after_flip()`);
    }
    const ch = await challenge("flip@example.com");
    eq((await auth.verifyMfa({ challenge: ch, code: code(begun.secret) })).principal.restriction, null);
  });
});

describe("first administrator", async () => {
  // Its own database: the shared one already has a root admin.
  const fresh = await createScenarioDb();
  afterAll(() => fresh.close());
  const fba = createBetterAuth(fresh.db, { secret: "s".repeat(40), baseURL: "http://localhost:3001", secureCookie: false });
  const fauth = createAuthService(fresh.db, fba);

  test("creates a root admin who can sign in, once; a second call is refused and leaves nothing behind", async () => {
    const made = await createFirstAdmin(fresh.db, { email: "  Owner@Example.COM ", password: "a long first password" });
    eq(made.email, "owner@example.com", "email is stored lower-case and trimmed");
    const roles = await fresh.q(`SELECT r.name, a.branch_id FROM staff_role_assignment a JOIN role r ON r.id = a.role_id WHERE a.user_id = $1`, [made.userId]);
    eq(roles, [{ name: "root_admin", branch_id: null }], "all-branches root admin");
    const signedIn = await fauth.signIn({ identifier: "OWNER@example.com", password: "a long first password" });
    if ("mfaRequired" in signedIn) throw new Error("a new account has no authenticator yet");
    eq(signedIn.principal.userId, made.userId, "signs in with the password");
    eq(signedIn.principal.restriction, "mfa_setup", "staff still enrol an authenticator first");
    eq(await fresh.q(`SELECT count(*)::int AS c FROM account WHERE user_id = $1 AND provider_id = 'credential'`, [made.userId]), [{ c: 1 }], "one credential account");
    const before = await fresh.q(`SELECT count(*)::int AS c FROM "user"`);
    await fails("invalid_input", () => createFirstAdmin(fresh.db, { email: "second@example.com", password: "another long password" }));
    eq(await fresh.q(`SELECT count(*)::int AS c FROM "user"`), before, "no second account");
  });

  test("a failure at any step leaves nothing behind and the same command can be run again", async () => {
    const own = await createScenarioDb();
    try {
      await own.q(`CREATE FUNCTION no_role_audit() RETURNS trigger AS $$ BEGIN IF NEW.action = 'role.assign' THEN RAISE EXCEPTION 'audit refused'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
      await own.q(`CREATE TRIGGER no_role_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION no_role_audit()`);
      let threw = false;
      await createFirstAdmin(own.db, { email: "retry@example.com", password: "a long first password" }).catch(() => (threw = true));
      eq(threw, true, "provisioning failed");
      eq(await own.q(`SELECT (SELECT count(*) FROM "user")::int AS u, (SELECT count(*) FROM account)::int AS a, (SELECT count(*) FROM staff_role_assignment)::int AS r`), [{ u: 0, a: 0, r: 0 }], "rolled back");
      await own.q(`DROP TRIGGER no_role_audit ON audit_log`);
      const made = await createFirstAdmin(own.db, { email: "retry@example.com", password: "a long first password" });
      eq(await own.q(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'role.assign' AND entity_id IS NOT NULL`), [{ c: 1 }], "role audit committed with it");
      eq(typeof made.userId, "string");
    } finally {
      await own.close();
    }
  });

  test("bad input is refused before anything is written", async () => {
    const before = await fresh.q(`SELECT count(*)::int AS c FROM "user"`);
    await fails("invalid_input", () => createFirstAdmin(fresh.db, { email: "not-an-email", password: "a long first password" }));
    await fails("weak_password", () => createFirstAdmin(fresh.db, { email: "x@example.com", password: "short" }));
    eq(await fresh.q(`SELECT count(*)::int AS c FROM "user"`), before, "nothing written");
  });
});

describe("staff issue a lecturer a temporary password", () => {
  let k = 0;
  async function lecturerWithLogin() {
    const email = `lect-tmp${++k}@example.com`;
    const u = await newUser({ email, password: null });
    const lid = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Temp Lecturer', $1)`, [u]);
    return { u, lid, email };
  }

  test("the lecturer can sign in with it, also once their portal is on; a new one replaces the old", async () => {
    const l = await lecturerWithLogin();
    const first = await auth.issueLecturerPassword({ lecturerId: l.lid, actor: root });
    const signed = await session(l.email, first.password);
    await q(`INSERT INTO staff_role_assignment (user_id, role_id) SELECT $1, id FROM role WHERE name = 'lecturer'`, [l.u]);
    const second = await auth.issueLecturerPassword({ lecturerId: l.lid, actor: root });
    await fails("unauthenticated", () => auth.authenticate(signed.token));
    await fails("invalid_credentials", () => auth.signIn({ identifier: l.email, password: first.password }));
    await session(l.email, second.password);
  });

  test("only with lecturers.manage, and never for an account that is also other staff, a student or a parent", async () => {
    const nobody = await newUser();
    const l = await lecturerWithLogin();
    await fails("forbidden", () => auth.issueLecturerPassword({ lecturerId: l.lid, actor: nobody }));
    const admin = await lecturerWithLogin();
    await acl.assignRole({ userId: admin.u, roleName: "root_admin", actor: root });
    await fails("forbidden", () => auth.issueLecturerPassword({ lecturerId: admin.lid, actor: root }));
    const pupil = await lecturerWithLogin();
    await q(`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ('LTMP1','Also Student','2005-01-01',$1)`, [pupil.u]);
    await fails("forbidden", () => auth.issueLecturerPassword({ lecturerId: pupil.lid, actor: root }));
    const parent = await lecturerWithLogin();
    await q(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Also Parent', '94771230077', $1, true)`, [parent.u]);
    await fails("forbidden", () => auth.issueLecturerPassword({ lecturerId: parent.lid, actor: root }));
    const none = await id(`INSERT INTO lecturer (full_name) VALUES ('No Login')`);
    await fails("not_found", () => auth.issueLecturerPassword({ lecturerId: none, actor: root }));
  });
});
