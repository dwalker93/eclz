/** The admin Dashboard: each panel's access rule, the branch filter, the organization's day and month, and what counts. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createDashboardService, createPaymentService, hmacSigner } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'Asia/Colombo', enabled_modules = '{"lecturer_portal": true}'`);
// 00:30 on 1 March in Colombo, still 28 February in UTC.
let clock = new Date("2027-02-28T19:00:00Z");
const now = () => clock;
const payments = createPaymentService(db, { signer: hmacSigner("s"), now });
const service = createDashboardService(db, { payments, now });
const acl = createAccessControlService(db);

let n = 0;
const newUser = (name = "") => id(`INSERT INTO "user" (email, name, status) VALUES ($1, $2, 'active')`, [`d${++n}@example.com`, name]);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
await q(`UPDATE branch SET name = 'Colombo' WHERE id = $1`, [b1]);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
const root = await newUser("Root");
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const staff = async (roleName: string, branchId = b1) => {
  const who = await newUser();
  await acl.assignRole({ userId: who, roleName, branchId, actor: root });
  return who;
};
const counselor = await staff("student_counselor");
const cashier = await staff("payment_handler");
const marker = await staff("attendance_marker");
const lecturerOnly = await newUser("Lecturer");
await q(`INSERT INTO lecturer (user_id, full_name) VALUES ($1, 'Lecturer')`, [lecturerOnly]);
await acl.assignRole({ userId: lecturerOnly, roleName: "lecturer", branchId: b1, actor: root });
const nobody = await newUser();

const student = async (name: string, branch: string | null, status = "active") => {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1,$2,'2014-05-01',$3)`, [`S${++n}`, name, status]);
  if (branch) await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`, [s, branch]);
  return s;
};
const amal = await student("Amal", b1);
const bimal = await student("Bimal", b2);
await student("Gone", b1, "suspended");
await student("No branch", null);

const subject = await id(`INSERT INTO subject (name) VALUES ('Physics')`);
const newCourse = (name: string, branchId: string, kind = "program", status = "active") =>
  id(`INSERT INTO course (branch_id, subject_id, name, kind, learning_mode, delivery_mode, attendance_enabled, status) VALUES ($1,$2,$3,$4,$5,'physical',$6,$7)`, [
    branchId, subject, name, kind, kind === "class" ? "scheduled" : "self_paced", kind === "class", status,
  ]);
const theory = await newCourse("Theory", b1, "class");
await newCourse("Pack", b1);
await newCourse("Old", b1, "program", "archived");
const kandy = await newCourse("Kandy class", b2, "class");
for (const name of ["Mr Silva", "Ms Perera"]) {
  const l = await id(`INSERT INTO lecturer (full_name) VALUES ($1)`, [name]);
  await q(`INSERT INTO lecturer_branch (lecturer_id, branch_id) VALUES ($1,$2)`, [l, b1]);
  await q(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1,$2,$3,50)`, [theory, l, name === "Mr Silva"]);
}
const session = (course: string, day: string, starts: string, ends: string, status = "scheduled") =>
  q(`INSERT INTO class_session (course_id, session_date, starts_at, ends_at, status) VALUES ($1,$2,$3,$4,$5)`, [course, day, starts, ends, status]);
await session(theory, "2027-02-28", "08:00", "10:00"); // yesterday
await session(theory, "2027-03-01", "00:00", "00:15"); // today, over
await session(theory, "2027-03-01", "00:15", "01:00"); // today, running
await session(theory, "2027-03-02", "08:00", "10:00", "cancelled");
await session(kandy, "2027-03-02", "09:00", "11:00");
for (const day of ["03", "04", "05", "06"]) await session(theory, `2027-03-${day}`, "08:00", "10:00");

// Verified payments are seeded without their allocations: this test is about what is counted, and the allocation guard has its own tests.
await q(`SET session_replication_role = replica`);
const method = await id(`INSERT INTO payment_method (organization_id, type, label) VALUES ((SELECT id FROM organization), 'cash', 'Cash desk')`);
const payment = (who: string, branch: string, amount: number, status: string, paidOn: string | null, submittedAt: string) =>
  id(
    `INSERT INTO payment (student_id, branch_id, payment_method_id, amount, status, paid_on, submitted_at, verified_by, verified_at, void_reason, voided_by, voided_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [who, branch, method, amount, status, paidOn, submittedAt,
      status === "pending_verification" ? null : root, status === "pending_verification" ? null : submittedAt,
      status === "voided" ? "x" : null, status === "voided" ? root : null, status === "voided" ? submittedAt : null],
  );
await payment(amal, b1, 100, "pending_verification", "2027-03-01", "2027-02-28T18:45:00Z");
await payment(bimal, b2, 200, "pending_verification", "2027-02-27", "2027-02-27T06:00:00Z");
await payment(amal, b1, 1000, "verified", "2027-03-01", "2027-02-28T18:40:00Z");
await payment(amal, b1, 2000, "verified", "2027-02-20", "2027-02-20T06:00:00Z");
await payment(amal, b1, 4000, "verified", "2026-11-01", "2026-11-01T06:00:00Z");
await payment(amal, b1, 8000, "verified", "2026-10-31", "2026-10-31T06:00:00Z");
await payment(amal, b1, 16000, "voided", "2027-02-20", "2027-02-20T07:00:00Z");
// No paid day: counted on the day it was submitted, in Colombo (1 January).
await payment(bimal, b2, 32000, "verified", null, "2026-12-31T20:00:00Z");

const invoice = (who: string, branch: string, due: string, total: number, paid: number, status: string) =>
  q(`INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, total, amount_paid, status) VALUES ($1,$2,'2026-01-01',$3,$4,$4,$5,$6)`, [who, branch, due, total, paid, status]);
await invoice(amal, b1, "2027-02-28", 500, 100, "partial"); // overdue: 400
await invoice(bimal, b2, "2027-02-01", 300, 0, "pending"); // overdue: 300
await invoice(amal, b1, "2027-03-01", 900, 0, "pending"); // due today
await invoice(amal, b1, "2027-02-01", 900, 900, "overdue"); // paid, stale label
await invoice(amal, b1, "2027-02-01", 900, 0, "cancelled");
await q(`SET session_replication_role = DEFAULT`);

const see = (actor: string, extra: { period?: "7d" | "30d" | "90d" | "month"; branchId?: string } = {}) => service.overview({ actor, period: extra.period ?? "30d", branchId: extra.branchId });

describe("the dashboard", () => {
  test("root sees every panel, counted on the organization's day", async () => {
    const d = await see(root);
    eq([d.today, d.from, d.timeZone], ["2027-03-01", "2027-01-31", "Asia/Colombo"]);
    eq(d.branches.map((b) => b.name), ["Colombo", "Kandy"]);
    eq(d.students, { total: 4, active: 3 });
    eq(d.courses, { active: 3, classes: 2, programs: 1 });
    eq(d.pending, { count: 2, amount: "300.00" });
    eq(d.overdue, { count: 2, amount: "700.00" });
    eq(d.sessions!.total, 6);
    eq(d.sessions!.rows.map((s) => [s.sessionDate, s.startsAt.slice(0, 5), s.courseName]), [
      ["2027-03-01", "00:15", "Theory"],
      ["2027-03-02", "09:00", "Kandy class"],
      ["2027-03-03", "08:00", "Theory"],
      ["2027-03-04", "08:00", "Theory"],
      ["2027-03-05", "08:00", "Theory"],
    ]);
    eq([d.sessions!.rows[0]!.lecturers, d.sessions!.rows[0]!.branchName, d.sessions!.rows[1]!.lecturers], ["Mr Silva, Ms Perera", "Colombo", null]);
    eq(d.trend, [
      { month: "2026-11", collected: "4000.00" },
      { month: "2026-12", collected: "0.00" },
      { month: "2027-01", collected: "32000.00" },
      { month: "2027-02", collected: "2000.00" },
      { month: "2027-03", collected: "1000.00" },
    ]);
  });

  test("the period changes only the recent payments and what was collected", async () => {
    const of = async (period: "7d" | "30d" | "90d" | "month") => {
      const d = await see(root, { period });
      return [d.from, d.recent!.collected, d.recent!.submitted, d.recent!.pending];
    };
    eq(await of("month"), ["2027-03-01", "1000.00", 2, 1]);
    eq(await of("7d"), ["2027-02-23", "1000.00", 3, 2]);
    eq(await of("30d"), ["2027-01-31", "3000.00", 5, 2]);
    eq(await of("90d"), ["2026-12-02", "35000.00", 6, 2]);
    eq((await see(root, { period: "month" })).pending, { count: 2, amount: "300.00" });
    const rows = (await see(root, { period: "90d" })).recent!.rows;
    eq([rows.length, rows[0]!.amount, rows[1]!.amount], [6, "100.00", "1000.00"]);
  });

  test("a panel the person has no permission for is absent, not zero", async () => {
    const at = async (actor: string) => {
      const d = await see(actor);
      return [d.students !== null, d.courses !== null, d.sessions !== null, d.pending !== null, d.recent !== null, d.trend !== null, d.overdue !== null];
    };
    eq(await at(counselor), [true, true, true, false, false, false, true]);
    eq(await at(cashier), [true, true, true, true, true, true, true]);
    eq(await at(marker), [true, true, true, false, false, false, false]);
    // Lecturers have their own portal; this one is for staff.
    await fails("forbidden", () => see(lecturerOnly));
    await fails("forbidden", () => see(nobody));
  });

  test("figures stay in the person's branches, and the filter narrows further without widening", async () => {
    const mine = await see(cashier);
    eq(mine.branches.map((b) => b.name), ["Colombo"]);
    eq([mine.students, mine.courses, mine.pending, mine.overdue], [{ total: 2, active: 1 }, { active: 2, classes: 1, programs: 1 }, { count: 1, amount: "100.00" }, { count: 1, amount: "400.00" }]);
    eq([mine.sessions!.total, mine.recent!.submitted, mine.recent!.collected, mine.trend![2]!.collected], [5, 4, "3000.00", "0.00"]);
    const other = await see(cashier, { branchId: b2 });
    eq([other.students, other.courses, other.sessions, other.pending, other.recent, other.trend, other.overdue], [null, null, null, null, null, null, null]);
    const narrowed = await see(root, { branchId: b2 });
    eq([narrowed.students, narrowed.courses, narrowed.pending, narrowed.overdue], [{ total: 1, active: 1 }, { active: 1, classes: 1, programs: 0 }, { count: 1, amount: "200.00" }, { count: 1, amount: "300.00" }]);
    eq([narrowed.sessions!.total, narrowed.recent!.submitted, narrowed.recent!.collected, narrowed.trend![2]!.collected], [1, 1, "0.00", "32000.00"]);
  });

  test("a branch written in capitals is the same branch", async () => {
    eq(await see(cashier, { branchId: b1.toUpperCase() }), await see(cashier, { branchId: b1 }));
    eq((await see(cashier, { branchId: b2.toUpperCase() })).students, null);
  });

  test("recent payments are read in the same snapshot as the totals", async () => {
    const seen: unknown[] = [];
    const spied = createDashboardService(db, { now, payments: { ...payments, list: (input, within) => (seen.push(within), payments.list(input, within)) } });
    await spied.overview({ actor: root, period: "30d" });
    eq([seen.length, seen[0] !== undefined], [1, true]);
  });

  test("teaching in another branch does not open that branch's courses", async () => {
    const both = await staff("payment_handler");
    await q(`INSERT INTO lecturer (user_id, full_name) VALUES ($1, 'Also teaches')`, [both]);
    await acl.assignRole({ userId: both, roleName: "lecturer", branchId: b2, actor: root });
    const d = await see(both);
    eq([d.courses, d.sessions!.total], [{ active: 2, classes: 1, programs: 1 }, 5]);
  });

  test("the menu count is for people who can verify, in their branches", async () => {
    eq(await service.menu(root), { pendingPayments: 2 });
    eq(await service.menu(cashier), { pendingPayments: 1 });
    eq(await service.menu(counselor), { pendingPayments: null });
    await fails("forbidden", () => service.menu(nobody));
  });
});
