/**
 * The reads of the admin payouts screen: the register (page, total, counts, filters), a payout's detail with where each entry came from, and the
 * lecturers' balances.
 */
import { afterAll, describe, test } from "bun:test";
import {
  createCommissionService,
  createEnrollmentService,
  createInvoicingService,
  createPaymentService,
  createPayoutService,
  hmacSigner,
  ServiceError,
} from "../src";
import { eq } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'UTC', enabled_modules = jsonb_set(COALESCE(enabled_modules,'{}'::jsonb), '{commissions}', 'true')`);

const now = () => new Date("2027-03-10T10:00:00Z");

const commissions = createCommissionService({ now });

const pay = createPaymentService(db, { signer: hmacSigner("s"), now, hooks: commissions.hooks });

const enrol = createEnrollmentService(db, { now });

const inv = createInvoicingService(db, { now });

const payouts = createPayoutService(db, { now });

const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);

const staff = await id(`INSERT INTO "user" (email) VALUES ('staff@example.com')`);

const g6 = String((await q(`SELECT id FROM grade_level ORDER BY ordinal OFFSET 5 LIMIT 1`))[0]!.id);

const subj = await id(`INSERT INTO subject (name) VALUES ('Science')`);

const slip = await id(`INSERT INTO file (storage_key, mime_type, size_bytes) VALUES ('slips/1.jpg', 'image/jpeg', 1000)`);

const bankMethod = String((await q(`SELECT id FROM payment_method WHERE type = 'bank_transfer'`))[0]!.id);

const bank = await id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES ($1, 'BOC', 'T', '1')`, [b1]);

let n = 0;

let ref = 0;

const lecturer = () => id(`INSERT INTO lecturer (full_name) VALUES ($1)`, [`Lecturer ${++n}`]);

const setRule = (lec: string, calc: string, rate: number, scope: { course?: string; subject?: string; grade?: string } = {}) =>
  id(`INSERT INTO commission_rule (lecturer_id, course_id, subject_id, grade_level_id, calc_type, commission_rate, effective_from) VALUES ($1,$2,$3,$4,$5,$6,'2020-01-01')`, [
    lec, scope.course ?? null, scope.subject ?? null, scope.grade ?? null, calc, rate,
  ]);

async function scenario(teachers: { lec: string; share: number }[], price = 10000) {
  const c = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'program','self_paced',false)`, [subj, b1, `Course ${++n}`]);
  for (const [i, t] of teachers.entries()) {
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1,$2,$3,$4)`, [c, t.lec, i === 0, t.share]);
  }
  const f = await id(`INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES ($1,$2,'Pkg',true,'one_time_package')`, [b1, c]);
  await q(`INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1,$2,'2020-01-01')`, [f, price]);
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [`C${++n}`, `Student ${n}`]);
  await q(`INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,'2027-01-01')`, [s, g6]);
  const r = await enrol.enrollStudent({ studentId: s, courseId: c });
  const item = String((await q(`SELECT id FROM invoice_item WHERE invoice_id = $1`, [r.invoiceId]))[0]!.id);
  return { course: c, student: s, invoiceId: r.invoiceId!, item };
}

async function payIt(sc: { student: string; invoiceId: string }, amount: string) {
  const sub = await pay.submitPayment({ studentId: sc.student, branchId: b1, paymentMethodId: bankMethod, bankAccountId: bank, slipFileId: slip, amount, paidOn: "2027-03-10", referenceNo: `R${++ref}`, submittedBy: staff, invoiceIds: [sc.invoiceId] } as never);
  await pay.verifyPayment({ paymentId: sub.id, verifiedBy: staff });
  return sub.id as string;
}

const entries = (lec: string) => q(`SELECT * FROM commission_entry WHERE lecturer_id = $1 ORDER BY created_at, id`, [lec]);

async function code(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (e) {
    return e instanceof ServiceError ? e.code : `other: ${String((e as Error).message).slice(0, 200)}`;
  }
  return "no error";
}

const myEntries = (lec: string) => q(`SELECT * FROM commission_entry WHERE lecturer_id = $1 ORDER BY created_at, id`, [lec]);


async function lecturerWithRule() {
  const lec = await lecturer();
  await setRule(lec, "percent", 10);
  return lec;
}


const periodEnd = "2027-03-11";
const ago = (lec: string, at: string) => q(`UPDATE commission_entry SET created_at = $2 WHERE lecturer_id = $1`, [lec, at]);

async function lecturerNamed(name: string) {
  const lec = String((await q(`INSERT INTO lecturer (full_name) VALUES ($1) RETURNING id`, [name]))[0]!.id);
  await setRule(lec, "percent", 10);
  return lec;
}

/** A payout of one paid-in course for a named lecturer, entries dated `at`, ending on `end`. */
async function payoutFor(name: string, end: string, at: string, steps: "draft" | "approved" | "paid") {
  const lec = await lecturerNamed(name);
  await payIt(await scenario([{ lec, share: 100 }]), "10000");
  await ago(lec, at);
  const r = await payouts.createPayout({ lecturerId: lec, periodEnd: end, createdBy: staff });
  if (r.status !== "created") throw new Error("expected created");
  if (steps !== "draft") await payouts.approvePayout({ payoutId: r.payout.id, approvedBy: staff });
  if (steps === "paid") await payouts.markPaid({ payoutId: r.payout.id, paidBy: staff, paymentReference: `TRX-${name}`, paidOn: "2027-03-10" });
  return { lec, payout: r.payout };
}

const A = await payoutFor("Alice Reads", "2027-02-15", "2027-02-01T10:00:00Z", "draft");
const B = await payoutFor("Bob_2 100% Reads", "2027-02-20", "2027-02-02T10:00:00Z", "approved");
const C = await payoutFor("Carol Reads", "2027-03-11", "2027-03-01T10:00:00Z", "paid");

const names = (r: { payouts: { lecturerName: string }[] }) => r.payouts.map((p) => p.lecturerName);

describe("The payout register", () => {
  test("a page with the lecturer's name, the total and the count of each status, newest period first", async () => {
    const r = await payouts.registerPayouts();
    eq(names(r), ["Carol Reads", "Bob_2 100% Reads", "Alice Reads"]);
    eq([r.total, r.counts], [3, { draft: 1, approved: 1, paid: 1 }]);
    eq(r.payouts[0]!.id, C.payout.id);
    eq(r.payouts[0]!.status, "paid");
    eq(r.payouts[0]!.netPayable, "9000.00");
  });
  test("a status filter narrows the page and the total but not the counts", async () => {
    const r = await payouts.registerPayouts({ status: "approved" });
    eq(names(r), ["Bob_2 100% Reads"]);
    eq([r.total, r.counts], [1, { draft: 1, approved: 1, paid: 1 }]);
  });
  test("a lecturer filter", async () => {
    const r = await payouts.registerPayouts({ lecturerId: A.lec });
    eq(names(r), ["Alice Reads"]);
    eq(r.counts, { draft: 1, approved: 0, paid: 0 });
  });
  test("search is a part of the lecturer's name, not case-sensitive, with % and _ as plain characters", async () => {
    eq(names(await payouts.registerPayouts({ search: "alice" })), ["Alice Reads"]);
    eq(names(await payouts.registerPayouts({ search: "  reads  " })).length, 3);
    eq(names(await payouts.registerPayouts({ search: "_2" })), ["Bob_2 100% Reads"]);
    eq(names(await payouts.registerPayouts({ search: "%" })), ["Bob_2 100% Reads"]);
    eq(names(await payouts.registerPayouts({ search: "_" })), ["Bob_2 100% Reads"]);
    eq(names(await payouts.registerPayouts({ search: "100%" })), ["Bob_2 100% Reads"]);
    eq((await payouts.registerPayouts({ search: "nobody" })).total, 0);
    eq((await payouts.registerPayouts({ search: "x" })).payouts.length, 0);
  });
  test("search follows into the counts", async () => {
    eq((await payouts.registerPayouts({ search: "alice" })).counts, { draft: 1, approved: 0, paid: 0 });
  });
  test("the days are inclusive and apply to the period end", async () => {
    eq(names(await payouts.registerPayouts({ from: "2027-02-20", to: "2027-02-20" })), ["Bob_2 100% Reads"]);
    eq(names(await payouts.registerPayouts({ from: "2027-02-21" })), ["Carol Reads"]);
    eq(names(await payouts.registerPayouts({ to: "2027-02-15" })), ["Alice Reads"]);
    eq((await payouts.registerPayouts({ from: "2027-02-16", to: "2027-02-19" })).total, 0);
    eq((await payouts.registerPayouts({ from: "2027-02-16", to: "2027-02-19" })).counts, { draft: 0, approved: 0, paid: 0 });
  });
  test("paging: limit, offset, and the total stays whole", async () => {
    const p2 = await payouts.registerPayouts({ limit: 1, offset: 1 });
    eq(names(p2), ["Bob_2 100% Reads"]);
    eq(p2.total, 3);
    eq((await payouts.registerPayouts({ limit: 2, offset: 2 })).payouts.length, 1);
    eq((await payouts.registerPayouts({ offset: 10 })).payouts.length, 0);
    eq((await payouts.registerPayouts({ limit: 0 })).payouts.length, 1);
    eq((await payouts.registerPayouts({ offset: -5 })).payouts.length, 3);
  });
  test("a page is at most 100 rows, the default is 20, and the search is cut at 100 characters", async () => {
    const lec = await lecturerNamed("y".repeat(100) + "zzz");
    for (let i = 0; i < 110; i++) {
      await q(
        `INSERT INTO teacher_payout (lecturer_id, period_start, period_end, gross_collected, commission_total, net_payable) VALUES ($1, DATE '2020-01-01' + $2::int, DATE '2020-01-02' + $2::int, 0, 0, 0)`,
        [lec, i],
      );
    }
    const big = await payouts.registerPayouts({ lecturerId: lec, limit: 500 });
    eq([big.payouts.length, big.total], [100, 110]);
    eq((await payouts.registerPayouts({ lecturerId: lec })).payouts.length, 20);
    eq((await payouts.registerPayouts({ search: "y".repeat(100) + "Q", lecturerId: lec, limit: 1 })).total, 110);
    eq((await payouts.registerPayouts({ search: "y".repeat(99) + "Q", lecturerId: lec, limit: 1 })).total, 0);
    await q(`DELETE FROM teacher_payout WHERE lecturer_id = $1`, [lec]);
  });
  test("a date that is not real is refused", async () => {
    eq(await code(() => payouts.registerPayouts({ from: "2027-02-30" })), "invalid_input");
    eq(await code(() => payouts.registerPayouts({ to: "2027-13-01" })), "invalid_input");
  });
});

describe("A payout's detail", () => {
  test("the payout with the lecturer's name, and each entry with its student, course and payment", async () => {
    const d = await payouts.payoutDetail({ payoutId: A.payout.id });
    eq(d.payout.lecturerName, "Alice Reads");
    eq(d.payout.status, "draft");
    eq(d.approvedByName, null);
    eq(d.entries.length, 1);
    const e = d.entries[0]!;
    eq(e.entryType, "accrual");
    eq(e.studentName?.startsWith("Student "), true);
    eq(e.studentNo?.startsWith("C"), true);
    eq(e.courseName?.startsWith("Course "), true);
    eq(e.paymentReference?.startsWith("R"), true);
    eq(e.paymentPaidOn, "2027-03-10");
    eq([e.baseAmount, e.commissionAmount, e.teacherAmount], ["10000.00", "1000.00", "9000.00"]);
    eq([e.calcTypeApplied, e.rateApplied, e.sharePercentApplied, e.capped], ["percent", "10.00", "100.00", false]);
  });
  test("who approved shows from approval on (the name, else the email)", async () => {
    eq((await payouts.payoutDetail({ payoutId: B.payout.id })).approvedByName, "staff@example.com");
    await q(`UPDATE "user" SET name = 'Staff Person' WHERE id = $1`, [staff]);
    eq((await payouts.payoutDetail({ payoutId: C.payout.id })).approvedByName, "Staff Person");
    await q(`UPDATE "user" SET name = '' WHERE id = $1`, [staff]);
  });
  test("a paid payout keeps its reference and day", async () => {
    const d = await payouts.payoutDetail({ payoutId: C.payout.id });
    eq([d.payout.status, d.payout.paymentReference, d.payout.paidOn], ["paid", "TRX-Carol Reads", "2027-03-10"]);
  });
  test("a reversal pulled into a draft is listed after the accrual, negative, with the entry it reverses", async () => {
    const lec = await lecturerNamed("Dina Reversal");
    const sc = await scenario([{ lec, share: 100 }]);
    const p = await payIt(sc, "10000");
    await payIt(await scenario([{ lec, share: 100 }]), "6000");
    await ago(lec, "2027-03-01T10:00:00Z");
    const r = await payouts.createPayout({ lecturerId: lec, periodEnd, createdBy: staff });
    if (r.status !== "created") throw new Error("expected created");
    await pay.voidPayment({ paymentId: p, voidedBy: staff, reason: "bounced" });
    const refreshed = await payouts.refreshDraft({ payoutId: r.payout.id });
    eq(refreshed.pulledReversals, 1);
    // The reversal was made later than the accruals, whatever the clock says today.
    await q(`UPDATE commission_entry SET created_at = '2027-03-02T10:00:00Z' WHERE lecturer_id = $1 AND entry_type = 'reversal'`, [lec]);
    const d = await payouts.payoutDetail({ payoutId: r.payout.id });
    eq(d.entries.length, 3);
    const rev = d.entries.find((e) => e.entryType === "reversal")!;
    const original = d.entries.find((e) => e.id === rev.reversesEntryId)!;
    eq(rev.teacherAmount, "-9000.00");
    eq(original.entryType, "accrual");
    eq([rev.studentNo, rev.courseName, rev.paymentReference], [original.studentNo, original.courseName, original.paymentReference]);
    eq(d.entries.map((e) => e.entryType), ["accrual", "accrual", "reversal"]);
  });
  test("an entry whose payment chain is broken is still listed, with no context, so the list adds up to the totals", async () => {
    const entry = String((await q(`SELECT id FROM commission_entry WHERE payout_id = $1`, [A.payout.id]))[0]!.id);
    await q(`SET session_replication_role = replica`);
    try {
      await q(`UPDATE commission_entry SET payment_allocation_id = '00000000-0000-4000-8000-0000000000aa' WHERE id = $1`, [entry]);
    } finally {
      await q(`SET session_replication_role = origin`);
    }
    const d = await payouts.payoutDetail({ payoutId: A.payout.id });
    eq(d.entries.length, 1);
    const e = d.entries[0]!;
    eq([e.studentNo, e.studentName, e.courseName, e.paymentReference, e.paymentPaidOn], [null, null, null, null, null]);
    eq(e.teacherAmount, "9000.00");
  });
  test("an unknown payout is not found", async () => {
    eq(await code(() => payouts.payoutDetail({ payoutId: "00000000-0000-4000-8000-000000000000" })), "not_found");
  });
});

describe("Lecturer balances", () => {
  test("lecturers with accrued, unpaid entries, by name, with the same numbers as the preview", async () => {
    const e = await lecturerNamed("Eve Balance");
    const f = await lecturerNamed("Finn Balance");
    await payIt(await scenario([{ lec: e, share: 100 }]), "10000");
    await payIt(await scenario([{ lec: e, share: 100 }]), "5000");
    await payIt(await scenario([{ lec: f, share: 100 }]), "2000");
    const all = await payouts.balances();
    const mine = all.filter((b) => b.lecturerName.endsWith("Balance"));
    eq(mine.map((b) => b.lecturerName), ["Eve Balance", "Finn Balance"]);
    eq([mine[0]!.entryCount, mine[0]!.gross, mine[0]!.commission, mine[0]!.net, mine[0]!.blocker], [2, "15000.00", "1500.00", "13500.00", null]);
    for (const b of mine) {
      const pv = await payouts.previewPayout({ lecturerId: b.lecturerId });
      eq([pv.entryCount, pv.gross, pv.commission, pv.net, pv.blocker], [b.entryCount, b.gross, b.commission, b.net, b.blocker]);
    }
  });
  test("lecturers whose entries are all settled, or who have none, are not listed", async () => {
    const all = await payouts.balances();
    eq(all.some((b) => b.lecturerName === "Alice Reads" || b.lecturerName === "Carol Reads"), false);
    await lecturerNamed("Gus Nothing");
    eq((await payouts.balances()).some((b) => b.lecturerName === "Gus Nothing"), false);
  });
  test("entries voided before any payout (payment voided) are not a balance", async () => {
    const lec = await lecturerNamed("Ivo Voided");
    const p = await payIt(await scenario([{ lec, share: 100 }]), "10000");
    await pay.voidPayment({ paymentId: p, voidedBy: staff, reason: "bounced" });
    eq((await q(`SELECT status, payout_id FROM commission_entry WHERE lecturer_id = $1`, [lec])).map((e) => [e.status, e.payout_id]), [["void", null]]);
    eq((await payouts.balances()).some((b) => b.lecturerName === "Ivo Voided"), false);
  });
  test("a lecturer whose carried-forward net is not positive is listed with the reason", async () => {
    const lec = await lecturerNamed("Hana Negative");
    const p = await payIt(await scenario([{ lec, share: 100 }]), "10000");
    await ago(lec, "2027-03-01T10:00:00Z");
    const r = await payouts.createPayout({ lecturerId: lec, periodEnd, createdBy: staff });
    if (r.status !== "created") throw new Error("expected created");
    await payouts.approvePayout({ payoutId: r.payout.id, approvedBy: staff });
    await payouts.markPaid({ payoutId: r.payout.id, paidBy: staff, paymentReference: "TRX-H", paidOn: "2027-03-10" });
    await pay.voidPayment({ paymentId: p, voidedBy: staff, reason: "chargeback" });
    const b = (await payouts.balances()).find((x) => x.lecturerName === "Hana Negative")!;
    eq([b.entryCount, b.net, b.blocker], [1, "-9000.00", "net_not_positive"]);
  });
  test("H9: with the module off the reads refuse", async () => {
    await q(`UPDATE organization SET enabled_modules = jsonb_set(enabled_modules, '{commissions}', 'false')`);
    eq(await code(() => payouts.balances()), "module_disabled");
    eq(await code(() => payouts.registerPayouts()), "module_disabled");
    eq(await code(() => payouts.payoutDetail({ payoutId: A.payout.id })), "module_disabled");
    await q(`UPDATE organization SET enabled_modules = jsonb_set(enabled_modules, '{commissions}', 'true')`);
  });
});
