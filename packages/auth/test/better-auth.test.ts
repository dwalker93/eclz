/**
 * The Better Auth setup (`createBetterAuth`): identifier sign-in with our limits, the two-step sign-in, sessions only for active users and as long as the
 * portals say. Step 3 of docs/better-auth-migration.md; the API does not use it yet.
 */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, normalizeSriLankaPhone } from "@workspace/domain";
import { createBetterAuth, totp } from "../src";
import { eq } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb();
afterAll(() => close());

// Starts at the real time: Better Auth reads session expiry against the real clock, so a fixed date would turn every session into an expired one once it passes.
let clock = new Date();
const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));
const MIN = 60_000;
const HOUR = 3_600_000;
const auth = createBetterAuth(db, { secret: "s".repeat(40), baseURL: "http://localhost:3001", secureCookie: false, now: () => clock });
const ctx = await auth.$context;
const acl = createAccessControlService(db);

const GOOD = "correct horse battery";
const goodHash = await ctx.password.hash(GOOD);
let n = 0;
/** A user with a credential account (unless `password: null`), the way our own code will create them. */
async function newUser(opts: { email?: string | null; username?: string; phone?: string; password?: string | null; status?: string } = {}) {
  const email = opts.email === undefined ? (opts.username ? null : `u${++n}@example.com`) : opts.email;
  const userId = await id(`INSERT INTO "user" (email, username, phone, status) VALUES ($1,$2,$3,$4)`, [email, opts.username ?? null, opts.phone ?? null, opts.status ?? "active"]);
  if (opts.password !== null) {
    await q(`INSERT INTO account (account_id, provider_id, user_id, password) VALUES ($1::text,'credential',$1::uuid,$2)`, [userId, opts.password ? await ctx.password.hash(opts.password) : goodHash]);
  }
  return userId;
}

type Result = { ok: true; status: number; body: any; cookie: string } | { ok: false; status: number; code: string };
async function signIn(identifier: string, password = GOOD, headers: Record<string, string> = {}): Promise<Result> {
  try {
    const res = (await (auth.api as any).signInIdentifier({ body: { identifier, password }, headers: new Headers(headers), asResponse: true })) as Response;
    if (!res.ok) return { ok: false, status: res.status, code: ((await res.json()) as { code?: string }).code ?? "" };
    const cookie = (res.headers.get("set-cookie") ?? "").split(",").map((c) => c.split(";")[0]!).filter((c) => c.includes("session_token")).join("; ");
    return { ok: true, status: res.status, body: await res.json(), cookie };
  } catch (e: any) {
    return { ok: false, status: e.statusCode ?? e.status, code: e.body?.code ?? String(e.message) };
  }
}
const sessionOf = async (cookie: string) => (await auth.api.getSession({ headers: new Headers({ cookie }) })) ?? null;
const count = async (sqlText: string, params: unknown[] = []) => Number((await q(sqlText, params))[0]!.c);

const root = await newUser({ email: "root@example.com" });
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });

describe("identifier sign-in", () => {
  test("an email in any case, a username, a parent's phone in any spelling, and a numeric username all work", async () => {
    const byEmail = await newUser({ email: "ann@example.com" });
    const byName = await newUser({ username: "Nimal.Perera" });
    const phone = normalizeSriLankaPhone("0771234567")!;
    const parent = await newUser({ username: `parent-${phone}`, phone });
    const numeric = await newUser({ username: "0712345678" });
    const cases: [string, string][] = [["Ann@Example.COM", byEmail], ["Nimal.Perera", byName], ["0771234567", parent], ["077 123 4567", parent], ["+94771234567", parent], ["0712345678", numeric]];
    for (const [identifier, userId] of cases) {
      const r = await signIn(identifier);
      if (!r.ok) throw new Error(`${identifier}: ${r.code}`);
      eq((await sessionOf(r.cookie))?.user.id, userId, identifier);
    }
    eq((await signIn("nimal.perera")).ok, false, "usernames are case-sensitive, as before");
  });

  test("every failure is the same answer: wrong password, no such user, disabled, no password, over-long identifier", async () => {
    const real = await newUser({ email: "real@example.com" });
    await newUser({ email: "off@example.com", status: "disabled" });
    await newUser({ email: "nopass@example.com", password: null });
    const answers = [
      await signIn("real@example.com", "wrong password here"),
      await signIn("nobody@example.com"),
      await signIn("off@example.com"),
      await signIn("nopass@example.com", ""),
      await signIn("x".repeat(500)),
    ];
    for (const a of answers) eq(a.ok === false && [a.status, a.code], [401, "INVALID_CREDENTIALS"] as unknown, "same status and code");
    eq(await count(`SELECT count(*) AS c FROM session WHERE user_id = $1`, [real]), 0, "no session was made");
    const off = await count(`SELECT count(*) AS c FROM "user" WHERE email = 'off@example.com'`);
    eq(off, 1, "the disabled user exists");
    eq(await count(`SELECT count(*) AS c FROM auth_rate_limit WHERE key LIKE 'signin:acct:%' AND key = 'signin:acct:' || (SELECT id FROM "user" WHERE email = 'off@example.com')`), 0, "a disabled account is not even tried");
  });

  test("an enrolled user gets the code challenge and no session until the code is verified", async () => {
    const userId = await newUser({ email: "enrolled@example.com" });
    const first = await signIn("enrolled@example.com");
    if (!first.ok) throw new Error("sign-in failed");
    const headers = new Headers({ cookie: first.cookie });
    const enrol = (await auth.api.enableTwoFactor({ body: { password: GOOD }, headers })) as unknown as { totpURI: string };
    const secret = new URL(enrol.totpURI).searchParams.get("secret")!;
    await auth.api.verifyTOTP({ body: { code: totp(secret, new Date()) }, headers });
    const sessionsBefore = await count(`SELECT count(*) AS c FROM session WHERE user_id = $1`, [userId]);
    const second = await signIn("enrolled@example.com");
    eq(second.ok && second.body, { twoFactorRedirect: true, twoFactorMethods: ["totp"] }, "challenge");
    eq(second.ok && (await sessionOf(second.cookie)), null, "no session from the challenge");
    eq(await count(`SELECT count(*) AS c FROM session WHERE user_id = $1`, [userId]), sessionsBefore, "none stored");
  });
});

describe("limits", () => {
  test("an identifier is limited whatever the password, and a success clears its count", async () => {
    await newUser({ email: "lim1@example.com" });
    for (let i = 0; i < 9; i++) await signIn("lim1@example.com", "wrong password here");
    eq((await signIn("lim1@example.com")).ok, true, "the 10th try, correct, signs in and clears the count");
    for (let i = 0; i < 9; i++) await signIn("lim1@example.com", "wrong password here");
    eq((await signIn("lim1@example.com")).ok, true, "9 more failures and a success: the count really was cleared");
    for (let i = 0; i < 10; i++) await signIn("lim1@example.com", "wrong password here");
    const r = await signIn("lim1@example.com");
    eq(!r.ok && [r.status, r.code], [429, "RATE_LIMITED"] as unknown, "after 10 failures even the right password is refused");
    advance(16 * MIN);
    eq((await signIn("lim1@example.com")).ok, true, "a new window");
  });

  test("an account's count is shared by every identifier that names it, so changing spelling does not dodge it", async () => {
    const acct = await newUser({ email: "lim2@example.com", username: "lim2name" });
    for (let i = 0; i < 5; i++) {
      await signIn("lim2@example.com", "wrong password here");
      await signIn("lim2name", "wrong password here");
    }
    eq((await signIn("lim2name")).ok, false, "10 failures across two identifiers lock the account");
    eq(await count(`SELECT count AS c FROM auth_rate_limit WHERE key = $1`, [`signin:acct:${acct}`]), 11, "one shared counter");
    advance(16 * MIN);
  });

  test("an address is limited across identifiers; the address comes from our own header only", async () => {
    await newUser({ email: "lim3@example.com" });
    for (let i = 0; i < 60; i++) await signIn(`nobody${i}@example.com`, GOOD, { "x-sms-client-ip": "203.0.113.9" });
    const r = await signIn("lim3@example.com", GOOD, { "x-sms-client-ip": "203.0.113.9" });
    eq(!r.ok && r.code, "RATE_LIMITED", "61st attempt from one address");
    eq((await signIn("lim3@example.com", GOOD, { "x-sms-client-ip": "203.0.113.10" })).ok, true, "another address is fine");
    eq((await signIn("lim3@example.com", GOOD, { "x-forwarded-for": "203.0.113.9" })).ok, true, "x-forwarded-for is not trusted here");
    advance(16 * MIN);
  }, 60_000);
});

describe("sessions", () => {
  test("staff sessions last hours, everyone else's days", async () => {
    const staff = await newUser({ email: "staff@example.com" });
    await acl.assignRole({ userId: staff, roleName: "root_admin", actor: root });
    const other = await newUser({ email: "plain@example.com" });
    const s1 = await signIn("staff@example.com");
    const s2 = await signIn("plain@example.com");
    if (!s1.ok || !s2.ok) throw new Error("sign-in failed");
    const rows = await q(`SELECT user_id, expires_at FROM session WHERE user_id = ANY($1)`, [[staff, other]]);
    const at = (u: string) => new Date(rows.find((r) => r.user_id === u)!.expires_at as string | Date).getTime();
    eq(at(staff) - clock.getTime(), 12 * HOUR, "staff: 12 hours");
    eq(at(other) - clock.getTime(), 30 * 24 * HOUR, "others: 30 days");
  });

  test("a disabled user cannot be given a session, even by code that skips the sign-in check", async () => {
    const off = await newUser({ email: "disabled@example.com", status: "disabled" });
    try {
      await ctx.internalAdapter.createSession(off);
    } catch {
      // Refused one way or another; what matters is that nothing was stored.
    }
    eq(await count(`SELECT count(*) AS c FROM session WHERE user_id = $1`, [off]), 0, "no session row");
  });
});
