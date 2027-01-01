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
/** The administrator's session, signed in by the first test and used by the payment test. */
let admin = "";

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
    admin = confirmed.cookie!;
    eq((await call("/auth/me", { cookie: s.cookie })).json.restriction, null, "fully signed in");

    const empty = await call("/admin/students", { cookie: s.cookie });
    eq([empty.status, empty.json], [200, { students: [], total: 0 }], "empty list on a new database");
    const branchId = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
    const made = await call("/admin/students", { method: "POST", cookie: s.cookie, body: { branchId, fullName: "Nimal Perera", dateOfBirth: "2010-04-02", contactPhone: "0771234567" } });
    eq(made.status < 300, true, `register: ${JSON.stringify(made.json)}`);
    const list = await call("/admin/students?q=nimal", { cookie: s.cookie });
    eq(list.json.students.map((x: { fullName: string }) => x.fullName), ["Nimal Perera"], "search finds the new student");
  });

  // The payment hooks are only as good as their wiring here: each has its own tests, and none of those would notice it missing from the running API.
  test("verifying a payment earns commission, settles a purchase and lifts the restriction; voiding it undoes them", async () => {
    const id = async (text: string, params: unknown[] = []) => String((await q(`${text} RETURNING id`, params))[0]!.id);
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"commissions": true}'::jsonb, overdue_action = 'notify_and_restrict'`);
    const branchId = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
    const subject = await id(`INSERT INTO subject (name) VALUES ('Wiring')`);
    const course = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Wiring course','program','self_paced',false)`, [subject, branchId]);
    const lecturer = await id(`INSERT INTO lecturer (full_name) VALUES ('Wiring Teacher')`);
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1,$2,true,100)`, [course, lecturer]);
    await q(`INSERT INTO commission_rule (lecturer_id, calc_type, commission_rate, effective_from) VALUES ($1,'percent',10,'2020-01-01')`, [lecturer]);
    const student = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('WIRE-1','Wiring Student','2010-01-01')`);
    const enrolment = await id(`INSERT INTO enrollment (course_id, student_id, access_status) VALUES ($1,$2,'restricted')`, [course, student]);
    const invoice = await id(`INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, discount_total, total, status) VALUES ($1,$2,'2026-01-01','2026-01-10',1000,0,1000,'overdue')`, [student, branchId]);
    const fee = await id(`INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES ($1,$2,'Package',true,'one_time_package')`, [branchId, course]);
    await q(`INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, description) VALUES ($1,'package_fee',1000,$2,$3,'Fee')`, [invoice, enrolment, fee]);
    // A book bought on the same invoice, waiting for that invoice to be paid.
    const book = await id(`INSERT INTO content_item (lecturer_id, kind, title, access_type, price, status) VALUES ($1,'physical_book','Wiring book','paid',1000,'published')`, [lecturer]);
    await q(`INSERT INTO content_branch (content_id, branch_id) VALUES ($1,$2)`, [book, branchId]);
    const purchase = await id(`INSERT INTO content_purchase (content_id, student_id, invoice_id, branch_id, channel, price) VALUES ($1,$2,$3,$4,'physical',1000)`, [book, student, invoice, branchId]);
    const state = async () => [
      (await q(`SELECT status FROM content_purchase WHERE id = $1`, [purchase]))[0]!.status,
      (await q(`SELECT access_status FROM enrollment WHERE id = $1`, [enrolment]))[0]!.access_status,
      (await q(`SELECT status, teacher_amount FROM commission_entry WHERE lecturer_id = $1`, [lecturer])).map((e) => `${e.status} ${e.teacher_amount}`),
    ];

    const paid = await call("/admin/payments/cash", { method: "POST", cookie: admin, body: { studentId: student, branchId, amount: "1000.00", invoiceIds: [invoice] } });
    eq(paid.status, 200, `cash: ${JSON.stringify(paid.json)}`);
    eq(await state(), ["paid", "active", ["accrued 900.00"]], "after the payment");
    const voided = await call(`/admin/payments/${paid.json.payment.id}/void`, { method: "POST", cookie: admin, body: { reason: "bounced" } });
    eq(voided.status, 200, `void: ${JSON.stringify(voided.json)}`);
    eq(await state(), ["pending", "restricted", ["void 900.00"]], "after the void");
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
    const jobs = { dispatchQueued: async () => ({}), runOverdueJob: async () => ({}), runDueSoonJob: async () => ({}), finalizeExpiredAttempts: async () => 0 };
    const withJobs = createDefaultApi({ ...base, jobs: { services: jobs, secret: "j".repeat(MIN_SECRET_LENGTH) } });
    const no = await withJobs.request("/internal/jobs/dispatch", { method: "POST" });
    eq(no.status, 401, "no bearer");
    const yes = await withJobs.request("/internal/jobs/dispatch", { method: "POST", headers: { authorization: `Bearer ${"j".repeat(MIN_SECRET_LENGTH)}` } });
    eq(yes.status, 200, "with the bearer");
    const shown = async (app: typeof api) => ((await (await app.request("/admin/integrations", { headers: { cookie: admin } })).json()) as { jobs: { configured: boolean } }).jobs.configured;
    eq([await shown(withJobs), await shown(api), await shown(createDefaultApi({ ...base, jobsConfigured: true }))], [true, false, true], "what Integrations says");
    eq((await api.request("/internal/jobs/dispatch", { method: "POST", headers: { origin: ORIGIN } })).status, 404, "without jobs the route does not exist");
  });
});
