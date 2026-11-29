/**
 * Better Auth on our migrated schema (`0001_better_auth`): the library works against our `user` table and its own four tables, with the plugins this
 * project will use. Step 2 of docs/better-auth-migration.md; the app does not use Better Auth yet.
 */
import { afterAll, describe, test } from "bun:test";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { twoFactor, username } from "better-auth/plugins";
import { baAccount, baSession, baTwoFactor, baVerification, user } from "@workspace/db/schema";
import { totp } from "../src";
import { eq } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, close } = await createScenarioDb();
afterAll(() => close());

// A stand-in for the parent first-login endpoint of step 3: issue a session for a user chosen by our own code.
const issueSession = {
  id: "test-issue",
  endpoints: {
    issue: createAuthEndpoint("/test/issue", { method: "POST" }, async (c) => {
      const u = await c.context.internalAdapter.findUserById((c.body as { userId: string }).userId);
      if (!u) return c.json({ ok: false });
      const session = await c.context.internalAdapter.createSession(u.id);
      await setSessionCookie(c, { session, user: u });
      return c.json({ ok: true });
    }),
  },
} satisfies BetterAuthPlugin;

const ba = betterAuth({
  secret: "s".repeat(40),
  baseURL: "http://localhost:3001",
  database: drizzleAdapter(db as any, { provider: "pg", schema: { user, session: baSession, account: baAccount, verification: baVerification, twoFactor: baTwoFactor } }),
  advanced: { database: { generateId: "uuid" } },
  emailAndPassword: { enabled: true },
  plugins: [username(), twoFactor(), issueSession],
});

const PASSWORD = "a long first password";
// How our own code provisions an account (Better Auth 1.7 asks where a user came from).
const SOURCE = { method: "admin" } as const;
const cookieOf = (h: Headers) => (h.get("set-cookie") ?? "").split(",").map((c) => c.split(";")[0]).join("; ");

describe("Better Auth on our schema", () => {
  test("username sign-in, authenticator setup, and the two-step sign-in that follows", async () => {
    const ctx = await ba.$context;
    const owner = await ctx.internalAdapter.createUser({ name: "Owner", email: "owner@example.com", emailVerified: false, username: "owner" }, SOURCE);
    await ctx.internalAdapter.linkAccount({ userId: owner.id, providerId: "credential", accountId: owner.id, password: await ctx.password.hash(PASSWORD) });

    const first = await ba.api.signInUsername({ body: { username: "owner", password: PASSWORD }, returnHeaders: true } as any);
    eq(typeof (first as any).response.token, "string", "a session after the password alone while there is no authenticator");
    const headers = new Headers({ cookie: cookieOf((first as any).headers) });

    const enrol = (await ba.api.enableTwoFactor({ body: { password: PASSWORD }, headers } as any)) as unknown as { backupCodes: string[]; totpURI: string };
    eq(enrol.backupCodes.length, 10, "backup codes");
    const secret = new URL(enrol.totpURI).searchParams.get("secret")!;
    const verified = await ba.api.verifyTOTP({ body: { code: totp(secret, new Date()) }, headers, returnHeaders: true } as any);
    eq(typeof (verified as any).response.token, "string", "the first code confirms the enrolment");

    const second = await ba.api.signInUsername({ body: { username: "owner", password: PASSWORD }, returnHeaders: true } as any);
    eq((second as any).response, { twoFactorRedirect: true, twoFactorMethods: ["totp"] }, "enrolled: the code is asked for and no session is issued");
    eq((await q(`SELECT two_factor_enabled FROM "user" WHERE id = $1`, [owner.id]))[0], { two_factor_enabled: true }, "flag on our user table");
  });

  test("a user with no email (a parent who signs in by phone) and a session issued by our own code", async () => {
    const ctx = await ba.$context;
    const parent = await ctx.internalAdapter.createUser({ name: "Parent", email: null as unknown as string /* Better Auth types email as required; our column is nullable and our own code creates such users */, emailVerified: false, username: "parent_one" }, SOURCE);
    const issued = await (ba.api as any).issue({ body: { userId: parent.id }, returnHeaders: true });
    const got = await ba.api.getSession({ headers: new Headers({ cookie: cookieOf(issued.headers) }) } as any);
    eq(got?.user.id, parent.id, "the session is read back");
    eq(got?.user.email, null, "no email");
  });

  test("deleting a user removes its sessions, accounts and authenticator rows", async () => {
    const ctx = await ba.$context;
    const u = await ctx.internalAdapter.createUser({ name: "Temp", email: "temp@example.com", emailVerified: false, username: "temp" }, SOURCE);
    await ctx.internalAdapter.linkAccount({ userId: u.id, providerId: "credential", accountId: u.id, password: "x" });
    await ctx.internalAdapter.createSession(u.id);
    await q(`DELETE FROM "user" WHERE id = $1`, [u.id]);
    for (const t of ["session", "account", "two_factor"]) eq((await q(`SELECT count(*)::int AS c FROM ${t} WHERE user_id = $1`, [u.id]))[0], { c: 0 }, t);
  });
});
