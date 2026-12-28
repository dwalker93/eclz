/**
 * The user-row lock protections of the auth service and the student login grant, on a real PostgreSQL server (PGlite has one connection and cannot show a
 * wait). Runs only when TEST_DATABASE_URL is set, for example:
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5544/postgres bun test --timeout 60000 test/concurrency.pg.test.ts
 *
 * Two kinds of test:
 *  - "takes the user-row lock": another connection holds `SELECT ... FOR UPDATE` on the user while the operation runs. An operation that locks the row waits
 *    (it has not finished after a pause) and finishes once the lock is released; one that does not lock it finishes at once. This is what a removed
 *    `.for("update")` shows up as.
 *  - race tests that run the real operations at the same time on separate connections and check the state that must hold whatever the order was.
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createDb } from "@workspace/db/client";
import { seedDefaults } from "@workspace/db/seed";
import { createStudentService, ServiceError, type Db, type ServiceErrorCode } from "@workspace/domain";
import { createAuthService, createBetterAuth, createFirstAdmin, type SignInResult } from "../src";

const url = process.env.TEST_DATABASE_URL;
const dir = resolve(import.meta.dir, "../../db/drizzle");
const tags = (JSON.parse(readFileSync(join(dir, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GOOD = "correct horse battery";
/** How long an operation must stay unfinished to count as waiting on a lock. Generous: hashing a password takes about 100 ms. */
const WAIT_MS = 1200;

describe.skipIf(!url)("user-row locks and login races (real PostgreSQL)", () => {
  const dbName = `eclz_authlock_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  type Sql = ReturnType<typeof createDb>["client"];
  let admin: Sql;
  let sql: Sql;
  let db: Db;
  let ba: ReturnType<typeof createBetterAuth>;
  let auth: ReturnType<typeof createAuthService>;
  let students: ReturnType<typeof createStudentService>;
  let ctx: Awaited<typeof ba.$context>;
  let root = "";
  let n = 0;

  const sms: string[] = [];
  /** Asks for a code (outside any lock a test holds) and reads it from the message. */
  async function codeFor(phone: string) {
    await sql`DELETE FROM auth_rate_limit`;
    await auth.requestFirstCode({ phone });
    return sms.at(-1)!.match(/\d{6}/)![0];
  }

  beforeAll(async () => {
    admin = createDb(url!).client;
    await admin.unsafe(`CREATE DATABASE ${dbName}`);
    const target = new URL(url!);
    target.pathname = `/${dbName}`;
    const created = createDb(target.toString());
    sql = created.client;
    db = created.db as unknown as Db;
    for (const t of tags) await sql.unsafe(readFileSync(join(dir, `${t}.sql`), "utf8"));
    await seedDefaults(db, { organizationName: "Test Institute", type: "institution" });
    await sql`UPDATE organization SET enabled_modules = '{"parent_portal": true}'::jsonb`;
    ba = createBetterAuth(db, { secret: "s".repeat(40), baseURL: "http://localhost:3001", secureCookie: false, sendSms: async (m) => void sms.push(m.body) });
    auth = createAuthService(db, ba);
    students = createStudentService(db);
    ctx = await ba.$context;
    root = (await createFirstAdmin(db, { email: "root@example.com", password: GOOD })).userId;
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    await admin?.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end({ timeout: 5 });
  });

  async function newUser(opts: { email?: string; password?: string | null } = {}) {
    const email = opts.email ?? `u${++n}@example.com`;
    const [u] = await sql`INSERT INTO "user" (email) VALUES (${email}) RETURNING id`;
    if (opts.password !== null) {
      await sql`INSERT INTO account (account_id, provider_id, user_id, password) VALUES (${u!.id}::text, 'credential', ${u!.id}::uuid, ${await ctx.password.hash(opts.password ?? GOOD)})`;
      await sleep(5); // a credential older than the sign-in that follows (the sign-in guard compares milliseconds)
    }
    return { id: u!.id as string, email };
  }
  async function newParent(phone: string, password: string | null = null) {
    const u = await newUser({ email: `parent-${phone}@example.com`, password });
    await sql`UPDATE "user" SET phone = ${phone}, username = ${`parent-${phone}`} WHERE id = ${u.id}`;
    const [g] = await sql`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Parent', ${phone}, ${u.id}, true) RETURNING id`;
    return { userId: u.id, guardianId: g!.id as string };
  }
  const count = async (text: string, ...params: unknown[]) => Number((await sql.unsafe(text, params as never[]))[0]!.c);
  const sessionsOf = (userId: string) => count(`SELECT count(*)::int AS c FROM session WHERE user_id = $1`, userId);
  const hasCredential = (userId: string) => count(`SELECT count(*)::int AS c FROM account WHERE user_id = $1 AND provider_id = 'credential' AND password IS NOT NULL`, userId);

  /** A transaction on its own connection that holds the user's row lock until `release`; `commit` ends it. */
  async function holdUserLock(userId: string) {
    const conn = await sql.reserve();
    const pid = (await conn`SELECT pg_backend_pid() AS pid`)[0]!.pid as number;
    await conn`BEGIN`;
    await conn`SELECT id FROM "user" WHERE id = ${userId} FOR UPDATE`;
    return {
      conn,
      /** Runs a statement inside the holder's transaction (a change that is committed together with releasing the lock). */
      run: (text: string) => conn.unsafe(text),
      async commit() {
        await conn`COMMIT`;
        conn.release();
      },
      async abandon() {
        await sql`SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE pid = ${pid} AND state = 'active' AND pid <> pg_backend_pid()`;
        await conn`ROLLBACK`.catch(() => {});
        conn.release();
      },
    };
  }
  type Settled<T> = { done: boolean; value?: T; error?: unknown };
  function track<T>(p: Promise<T>): Settled<T> {
    const s: Settled<T> = { done: false };
    p.then((v) => ((s.done = true), (s.value = v)), (e) => ((s.done = true), (s.error = e)));
    return s;
  }
  /**
   * Starts `op` while another connection holds the user's lock: it must still be unfinished after WAIT_MS, and it must settle once the lock is released.
   * `during` may inspect the state meanwhile; `change` may be run in the holder's transaction before it commits. Returns how the operation ended.
   */
  async function lockedUser<T>(userId: string, op: () => Promise<T>, opts: { during?: () => Promise<void>; change?: string } = {}): Promise<Settled<T>> {
    const held = await holdUserLock(userId);
    try {
      const running = track(op());
      await sleep(WAIT_MS);
      expect(running.done).toBe(false);
      await opts.during?.();
      if (opts.change) await held.run(opts.change);
      await held.commit();
      for (let i = 0; i < 100 && !running.done; i++) await sleep(100);
      expect(running.done).toBe(true);
      return running;
    } catch (e) {
      await held.abandon();
      throw e;
    }
  }
  const failedWith = (s: Settled<unknown>, code: ServiceErrorCode) => {
    expect(s.error).toBeInstanceOf(ServiceError);
    expect((s.error as ServiceError).code).toBe(code);
  };

  test("password sign-in takes the user-row lock after the session exists, and a credential changed meanwhile ends that session", async () => {
    // A held FOR UPDATE would already stop the session insert itself (its foreign key to the user needs a share lock), before the guard runs. So the lock is
    // taken right after the session was inserted, which is the point the guard has to protect.
    const u = await newUser();
    const make = ctx.internalAdapter.createSession.bind(ctx.internalAdapter);
    let held: Awaited<ReturnType<typeof holdUserLock>> | undefined;
    const spy = spyOn(ctx.internalAdapter, "createSession").mockImplementation(async (...args: Parameters<typeof make>) => {
      const made = await make(...args);
      held = await holdUserLock(u.id);
      return made;
    });
    try {
      const running = track(auth.signIn({ identifier: u.email, password: GOOD }));
      for (let i = 0; i < 100 && !held; i++) await sleep(50);
      expect(held).toBeDefined();
      await sleep(WAIT_MS);
      expect(running.done).toBe(false); // the guard is waiting for the lock
      expect(await sessionsOf(u.id)).toBe(1); // the session exists until the guard has looked
      await held!.run(`UPDATE account SET password = 'replaced', updated_at = now() WHERE user_id = '${u.id}' AND provider_id = 'credential'`);
      await held!.commit();
      for (let i = 0; i < 100 && !running.done; i++) await sleep(50);
      failedWith(running, "invalid_credentials");
      expect(await sessionsOf(u.id)).toBe(0);
    } catch (e) {
      await held?.abandon();
      throw e;
    } finally {
      spy.mockRestore();
    }
  });

  test("a password replaced between the check and the guard ends the session even when the new credential looks older than the sign-in (a slow clock, or the same millisecond)", async () => {
    const u = await newUser();
    const newHash = await ctx.password.hash("another long passphrase");
    const make = ctx.internalAdapter.createSession.bind(ctx.internalAdapter);
    let held: Awaited<ReturnType<typeof holdUserLock>> | undefined;
    const spy = spyOn(ctx.internalAdapter, "createSession").mockImplementation(async (...args: Parameters<typeof make>) => {
      const made = await make(...args);
      held = await holdUserLock(u.id);
      return made;
    });
    try {
      const running = track(auth.signIn({ identifier: u.email, password: GOOD }));
      for (let i = 0; i < 100 && !held; i++) await sleep(50);
      expect(held).toBeDefined();
      await sleep(WAIT_MS);
      expect(running.done).toBe(false);
      // The replacement is stamped an hour in the past: a time comparison would take the credential for older than the sign-in and let the session stand.
      await held!.run(`UPDATE account SET password = '${newHash}', updated_at = now() - interval '1 hour' WHERE user_id = '${u.id}' AND provider_id = 'credential'`);
      await held!.commit();
      for (let i = 0; i < 100 && !running.done; i++) await sleep(50);
      failedWith(running, "invalid_credentials");
      expect(await sessionsOf(u.id)).toBe(0);
    } catch (e) {
      await held?.abandon();
      throw e;
    } finally {
      spy.mockRestore();
    }
  });

  test("a change to the SAME password between the check and the guard still ends the session (new hash, same text)", async () => {
    const u = await newUser();
    const rehash = await ctx.password.hash(GOOD);
    const make = ctx.internalAdapter.createSession.bind(ctx.internalAdapter);
    let held: Awaited<ReturnType<typeof holdUserLock>> | undefined;
    const spy = spyOn(ctx.internalAdapter, "createSession").mockImplementation(async (...args: Parameters<typeof make>) => {
      const made = await make(...args);
      held = await holdUserLock(u.id);
      return made;
    });
    try {
      const running = track(auth.signIn({ identifier: u.email, password: GOOD }));
      for (let i = 0; i < 100 && !held; i++) await sleep(50);
      expect(held).toBeDefined();
      await sleep(WAIT_MS);
      expect(running.done).toBe(false);
      // changePassword to the same text: a fresh hash, and the password still verifies. The sign-in that checked the old hash must not keep its session.
      await held!.run(`UPDATE account SET password = '${rehash}' WHERE user_id = '${u.id}' AND provider_id = 'credential'`);
      await held!.commit();
      for (let i = 0; i < 100 && !running.done; i++) await sleep(50);
      failedWith(running, "invalid_credentials");
      expect(await sessionsOf(u.id)).toBe(0);
    } catch (e) {
      await held?.abandon();
      throw e;
    } finally {
      spy.mockRestore();
    }
  });

  test("password sign-in with an unchanged credential waits for the lock and then succeeds", async () => {
    const u = await newUser();
    const outcome = await lockedUser(u.id, () => auth.signIn({ identifier: u.email, password: GOOD }));
    expect(outcome.error).toBeUndefined();
    expect((outcome.value as SignInResult & { token?: string }).token).toBeString();
    expect(await sessionsOf(u.id)).toBe(1);
  });

  test("a parent's reset takes the lock before it touches the credential", async () => {
    // Other statements of the reset also wait on a held lock, so waiting alone does not show the explicit lock. What it is for: the credential must not be
    // touched before the lock is won (a first password being stored under the same lock would otherwise survive the reset).
    const p = await newParent("94770000011", GOOD);
    const outcome = await lockedUser(p.userId, () => auth.resetParentPassword({ guardianId: p.guardianId, actor: root }), {
      // An uncommitted delete is invisible to a plain read, but the row it has locked is not: NOWAIT fails if the reset has already reached the credential.
      during: async () => {
        await sql.begin(async (tx) => {
          await tx`SELECT id FROM account WHERE user_id = ${p.userId} AND provider_id = 'credential' FOR UPDATE NOWAIT`;
        });
      },
    });
    expect(outcome.error).toBeUndefined();
    expect(await hasCredential(p.userId)).toBe(0);
  });

  test("first login re-checks under the lock: a password set while it waited refuses it, and no session is left", async () => {
    const a = await newParent("94770000001");
    const code = await codeFor("0770000001");
    const refused = await lockedUser(a.userId, () => auth.firstLogin({ phone: "0770000001", code }), {
      change: `INSERT INTO account (account_id, provider_id, user_id, password) VALUES ('${a.userId}', 'credential', '${a.userId}', 'a-hash')`,
    });
    failedWith(refused, "invalid_code");
    expect(await sessionsOf(a.userId)).toBe(0);
    // without a change it waits and then gives the restricted session
    await sql`DELETE FROM account WHERE user_id = ${a.userId}`;
    const again = await codeFor("0770000001");
    const ok = await lockedUser(a.userId, () => auth.firstLogin({ phone: "0770000001", code: again }));
    expect(ok.error).toBeUndefined();
    expect(await sessionsOf(a.userId)).toBe(1);
  });

  test("a code asked for while a password is being set is neither stored nor sent", async () => {
    const a = await newParent("94770000003");
    const before = sms.length;
    await sql`DELETE FROM auth_rate_limit`;
    const asked = await lockedUser(a.userId, () => auth.requestFirstCode({ phone: "0770000003" }), {
      change: `INSERT INTO account (account_id, provider_id, user_id, password) VALUES ('${a.userId}', 'credential', '${a.userId}', 'a-hash')`,
    });
    expect(asked.error).toBeUndefined();
    expect(sms.length).toBe(before);
    expect(await count(`SELECT count(*)::int AS c FROM verification WHERE identifier = $1`, `first-code:${a.userId}`)).toBe(0);
  });

  test("a first password and a temporary password each take the user-row lock", async () => {
    const b = await newParent("94770000002");
    const sess = (await auth.firstLogin({ phone: "0770000002", code: await codeFor("0770000002") })).token;
    const set = await lockedUser(b.userId, () => auth.setPassword({ token: sess, newPassword: "a brand new password" }));
    expect(set.error).toBeUndefined();
    expect(await hasCredential(b.userId)).toBe(1);

    const su = await newUser();
    const [stu] = await sql`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ('PGL-1', 'Locked Student', '2005-01-01', ${su.id}) RETURNING id`;
    const temp = await lockedUser(su.id, () => auth.issueStudentPassword({ studentId: stu!.id, actor: root }), {
      during: async () => {
        expect(await count(`SELECT count(*)::int AS c FROM audit_log WHERE entity_id = $1 AND action = 'user.temporary_password_issued'`, su.id)).toBe(0);
      },
    });
    expect(temp.error).toBeUndefined();
    expect(await sessionsOf(su.id)).toBe(0);
  });

  test("changing a password takes the user-row lock and a password changed meanwhile refuses it", async () => {
    const u = await newUser();
    const s = (await auth.signIn({ identifier: u.email, password: GOOD })) as { token: string };
    const outcome = await lockedUser(u.id, () => auth.changePassword({ token: s.token, currentPassword: GOOD, newPassword: "another new password" }), {
      change: `UPDATE account SET password = 'changed elsewhere', updated_at = now() WHERE user_id = '${u.id}' AND provider_id = 'credential'`,
    });
    failedWith(outcome, "invalid_credentials");
  });

  test("a parent's first password set and the staff reset racing: whatever the order, no password and no session outlive the reset", async () => {
    for (let round = 0; round < 6; round++) {
      const intl = `9477000${1000 + round}`;
      const p = await newParent(intl);
      const token = (await auth.firstLogin({ phone: `0${intl.slice(2)}`, code: await codeFor(`0${intl.slice(2)}`) })).token;
      const results = await Promise.allSettled([
        auth.setPassword({ token, newPassword: `a long new password ${round}` }),
        auth.resetParentPassword({ guardianId: p.guardianId, actor: root }),
      ]);
      expect(results[1]!.status).toBe("fulfilled");
      if (results[0]!.status === "rejected") expect((results[0].reason as ServiceError).code).toBe("unauthenticated");
      expect(await hasCredential(p.userId)).toBe(0);
      expect(await sessionsOf(p.userId)).toBe(0);
    }
  });

  test("an identifier that lands on another user after the lookup (an email moved meanwhile): that user's session is ended and the first account does not count as signed in", async () => {
    // The sign-in finds account A by its email, but before Better Auth looks the email up again, A's email moves away and user B takes it. B has the same
    // password, so the password check passes and the session is B's. The credential of A is unchanged, so only the session's owner gives it away.
    const a = await newUser();
    const b = await newUser();
    const find = ctx.internalAdapter.findUserByEmail.bind(ctx.internalAdapter);
    let moved = false;
    const spy = spyOn(ctx.internalAdapter, "findUserByEmail").mockImplementation(async (...args: Parameters<typeof find>) => {
      if (!moved) {
        moved = true;
        await sql`UPDATE "user" SET email = ${`moved-${a.id}@example.com`} WHERE id = ${a.id}`;
        await sql`UPDATE "user" SET email = ${a.email} WHERE id = ${b.id}`;
      }
      return find(...args);
    });
    try {
      const running = track(auth.signIn({ identifier: a.email, password: GOOD }));
      for (let i = 0; i < 100 && !running.done; i++) await sleep(50);
      expect(moved).toBe(true);
      failedWith(running, "invalid_credentials");
      expect(await sessionsOf(b.id)).toBe(0);
      expect(await sessionsOf(a.id)).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  test("a temporary password issued while a sign-in is between the password check and the session: only the new password ends up with a session", async () => {
    for (let round = 0; round < 4; round++) {
      const u = await newUser();
      const [stu] = await sql`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES (${`PGR-${round}`}, 'Race Student', '2005-01-01', ${u.id}) RETURNING id`;
      // Hold the sign-in right after Better Auth accepted the password (before the session is made) until the reset has committed.
      const make = ctx.internalAdapter.createSession.bind(ctx.internalAdapter);
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let reached!: () => void;
      const atGate = new Promise<void>((r) => (reached = r));
      const spy = spyOn(ctx.internalAdapter, "createSession").mockImplementation(async (...args: Parameters<typeof make>) => {
        reached();
        await gate;
        return make(...args);
      });
      try {
        const signIn = track(auth.signIn({ identifier: u.email, password: GOOD }));
        await atGate;
        const issued = await auth.issueStudentPassword({ studentId: stu!.id, actor: root });
        release();
        for (let i = 0; i < 100 && !signIn.done; i++) await sleep(50);
        failedWith(signIn, "invalid_credentials");
        expect(await sessionsOf(u.id)).toBe(0);
        const fresh = (await auth.signIn({ identifier: u.email, password: issued.password })) as { token: string };
        expect(fresh.token).toBeString();
      } finally {
        spy.mockRestore();
      }
    }
  });

  test("granting a login: one student gets one, and two students asking for the same username or email get one winner and an ordinary refusal", async () => {
    const mk = async (no: string) => (await students.register({ actor: root, fullName: `Student ${no}`, dateOfBirth: "2005-05-05" })).student.id as string;
    const settle = async (calls: Promise<unknown>[]) => {
      const out = await Promise.allSettled(calls);
      return { ok: out.filter((o) => o.status === "fulfilled").length, refused: out.filter((o) => o.status === "rejected").map((o) => (o as PromiseRejectedResult).reason) };
    };

    // the same student twice
    const one = await mk("one");
    const same = await settle([students.grantLogin({ studentId: one, actor: root, username: "same.student.a" }), students.grantLogin({ studentId: one, actor: root, username: "same.student.b" })]);
    expect(same.ok).toBe(1);
    expect((same.refused[0] as ServiceError).code).toBe("student_has_login");
    expect(await count(`SELECT count(*)::int AS c FROM "user" WHERE username LIKE 'same.student.%'`)).toBe(1);

    // two students, one username: the loser may lose at the pre-check or at the unique index, and says the same thing either way
    for (let round = 0; round < 6; round++) {
      const a = await mk(`ua${round}`);
      const b = await mk(`ub${round}`);
      const name = `shared.name.${round}`;
      const r = await settle([students.grantLogin({ studentId: a, actor: root, username: name }), students.grantLogin({ studentId: b, actor: root, username: name })]);
      expect(r.ok).toBe(1);
      expect(r.refused).toHaveLength(1);
      expect(r.refused[0]).toBeInstanceOf(ServiceError);
      expect((r.refused[0] as ServiceError).code).toBe("invalid_input");
      expect(await count(`SELECT count(*)::int AS c FROM "user" WHERE username = $1`, name)).toBe(1);
      expect(await count(`SELECT count(*)::int AS c FROM student WHERE id IN ($1, $2) AND user_id IS NOT NULL`, a, b)).toBe(1);
    }

    // two students, one email
    for (let round = 0; round < 6; round++) {
      const a = await mk(`ea${round}`);
      const b = await mk(`eb${round}`);
      const email = `shared${round}@example.com`;
      const r = await settle([students.grantLogin({ studentId: a, actor: root, email }), students.grantLogin({ studentId: b, actor: root, email })]);
      expect(r.ok).toBe(1);
      expect((r.refused[0] as ServiceError).code).toBe("invalid_input");
      expect(await count(`SELECT count(*)::int AS c FROM "user" WHERE email = $1`, email)).toBe(1);
    }
  });

  test("the unique-violation path itself: a name taken after the pre-check is refused with the same words, and nothing is left behind", async () => {
    // Hold the student's own row lock-free path open: take the username in a transaction that has not committed yet. The grant passes its pre-check (it cannot
    // see the uncommitted row), waits at the unique index, and fails there once the other transaction commits.
    const stu = (await students.register({ actor: root, fullName: "Late Loser", dateOfBirth: "2005-05-05" })).student.id as string;
    const usersBefore = await count(`SELECT count(*)::int AS c FROM "user"`);
    const conn = await sql.reserve();
    let open = false;
    try {
      await conn`BEGIN`;
      open = true;
      await conn`INSERT INTO "user" (username) VALUES ('taken.in.flight')`;
      const grant = track(students.grantLogin({ studentId: stu, actor: root, username: "taken.in.flight" }));
      await sleep(WAIT_MS);
      expect(grant.done).toBe(false); // stuck at the unique index, past its pre-check
      await conn`COMMIT`;
      open = false;
      for (let i = 0; i < 100 && !grant.done; i++) await sleep(50);
      failedWith(grant, "invalid_input");
    } finally {
      if (open) await conn`ROLLBACK`.catch(() => {});
      conn.release();
    }
    expect(await count(`SELECT count(*)::int AS c FROM "user"`)).toBe(usersBefore + 1); // only the other transaction's user
    expect(await count(`SELECT count(*)::int AS c FROM student WHERE id = $1 AND user_id IS NULL`, stu)).toBe(1);
    expect(await count(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'student.grant_login' AND entity_id = $1`, stu)).toBe(0);
  });
});
