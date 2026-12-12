/**
 * The assembled API (`createDefaultApi`): every service on one database, sign-in of the first administrator over HTTP, a real student list.
 */
import { afterAll, describe, test } from "bun:test";
import { createFirstAdmin, totp } from "@workspace/auth";
import { createDefaultApi, MIN_SECRET_LENGTH } from "../src";
import { eq } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, close } = await createScenarioDb();
afterAll(() => close());

const ORIGIN = "https://admin.example.test";
const SECRET = "x".repeat(MIN_SECRET_LENGTH);
const base = { db, authSecret: SECRET, receiptSecret: "y".repeat(MIN_SECRET_LENGTH), trustedOrigins: [ORIGIN] };
const api = createDefaultApi(base);

async function call(path: string, opts: { method?: string; body?: unknown; cookie?: string } = {}) {
  const method = opts.method ?? "GET";
  const headers: Record<string, string> = {};
  if (method !== "GET") headers.origin = ORIGIN;
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await api.request(path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const set = res.headers.get("set-cookie");
  return { status: res.status, json: (await res.json().catch(() => null)) as any, cookie: set ? set.split(";")[0]! : (undefined as string | undefined) };
}

describe("createDefaultApi", () => {
  test("the first administrator signs in, enrols an authenticator and reads the student list", async () => {
    await createFirstAdmin(db, { email: "owner@example.com", password: "a long first password" });
    const s = await call("/auth/sign-in", { method: "POST", body: { identifier: "owner@example.com", password: "a long first password" } });
    eq(s.status, 200, "sign in");
    eq(s.json.restriction, "mfa_setup", "authenticator enrolment comes first");
    eq((await call("/admin/students", { cookie: s.cookie })).status, 403, "half signed in opens nothing");
    const begun = await call("/auth/mfa/begin", { method: "POST", cookie: s.cookie, body: { password: "a long first password" } });
    eq(begun.status, 200, "begin");
    eq(begun.json.recoveryCodes.length > 0, true, "recovery codes come with the key");
    const confirmed = await call("/auth/mfa/confirm", { method: "POST", cookie: s.cookie, body: { code: totp(begun.json.secret, new Date()) } });
    eq(confirmed.status, 200, "confirm");
    // Confirming replaced the session: the new cookie works, the old one no longer does.
    eq((await call("/auth/me", { cookie: s.cookie })).status, 401, "the old session is gone");
    s.cookie = confirmed.cookie;
    eq((await call("/auth/me", { cookie: s.cookie })).json.restriction, null, "fully signed in");

    const empty = await call("/admin/students", { cookie: s.cookie });
    eq([empty.status, empty.json], [200, { students: [], total: 0 }], "empty list on a new database");
    const branchId = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
    const made = await call("/admin/students", { method: "POST", cookie: s.cookie, body: { branchId, fullName: "Nimal Perera", dateOfBirth: "2010-04-02", contactPhone: "0771234567" } });
    eq(made.status < 300, true, `register: ${JSON.stringify(made.json)}`);
    const list = await call("/admin/students?q=nimal", { cookie: s.cookie });
    eq(list.json.students.map((x: { fullName: string }) => x.fullName), ["Nimal Perera"], "search finds the new student");
  });

  test("short secrets and missing origins stop start-up", () => {
    for (const bad of [{ authSecret: "short" }, { receiptSecret: "short" }]) {
      let e: unknown;
      try { createDefaultApi({ ...base, ...bad }); } catch (x) { e = x; }
      eq(String((e as Error)?.message).includes(`at least ${MIN_SECRET_LENGTH} characters`), true, JSON.stringify(bad));
    }
    let e: unknown;
    try { createDefaultApi({ ...base, trustedOrigins: [] }); } catch (x) { e = x; }
    eq(e instanceof Error, true, "no trusted origin");
  });

  test("with jobs given, /internal/jobs exists and wants the secret", async () => {
    const jobs = { dispatchQueued: async () => ({}), runOverdueJob: async () => ({}), runDueSoonJob: async () => ({}) };
    const withJobs = createDefaultApi({ ...base, jobs: { services: jobs, secret: "j".repeat(MIN_SECRET_LENGTH) } });
    const no = await withJobs.request("/internal/jobs/dispatch", { method: "POST" });
    eq(no.status, 401, "no bearer");
    const yes = await withJobs.request("/internal/jobs/dispatch", { method: "POST", headers: { authorization: `Bearer ${"j".repeat(MIN_SECRET_LENGTH)}` } });
    eq(yes.status, 200, "with the bearer");
    eq((await api.request("/internal/jobs/dispatch", { method: "POST", headers: { origin: ORIGIN } })).status, 404, "without jobs the route does not exist");
  });
});
