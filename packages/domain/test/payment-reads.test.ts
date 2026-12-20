/**
 * The admin screen's reads of payments: the register (scope, filters, counts, paging), one payment, the allocator's open items, cash entry's picker and options.
 */
import { afterAll, describe, test } from "bun:test";
import { createPaymentService, hmacSigner } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: false });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'Asia/Colombo'`);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
const staff = await id(`INSERT INTO "user" (email, name) VALUES ('staff@example.com', 'Nadeesha')`);
const bankMethod = String((await q(`SELECT id FROM payment_method WHERE type = 'bank_transfer'`))[0]!.id);
const bank1 = await id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES ($1, 'BOC', 'Test Institute', '1234567890')`, [b1]);
const bank2 = await id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES ($1, 'Sampath', 'Test Institute', '99887766')`, [b2]);
await id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number, is_active) VALUES ($1, 'Closed', 'Test Institute', '5555', false)`, [b1]);
const slip = await id(`INSERT INTO file (storage_key, mime_type, size_bytes) VALUES ('slips/1.jpg', 'image/jpeg', 1000)`);
const s1 = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S1', 'Nimal Perera', '2014-05-01')`);
const s2 = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S2', 'Kamal 100% Silva', '2013-02-01')`);
const s3 = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S3', 'Sunil Fernando', '2012-02-01')`);
const subj = await id(`INSERT INTO subject (name) VALUES ('Science')`);
const course = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode) VALUES ($1, $2, 'Grade 6 Science', 'class', 'scheduled')`, [subj, b1]);
const fee = await id(`INSERT INTO fee_structure (branch_id, course_id, name, billing_type) VALUES ($1, $2, 'Package', 'one_time_package')`, [b1, course]);
const enr = (student: string) => id(`INSERT INTO enrollment (course_id, student_id, fee_structure_id) VALUES ($1, $2, $3)`, [course, student, fee]);
const [e1, e2, e3] = [await enr(s1), await enr(s2), await enr(s3)];

const svc = createPaymentService(db, { signer: hmacSigner("test-secret") });

const mkInvoice = (student: string, branch: string, due: string, total: number, discount = 0, status = "pending") =>
  id(`INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, discount_total, total, status) VALUES ($1, $2, '2026-12-01', $3, $4, $5, $6, $7)`, [student, branch, due, total + discount, discount, total, status]);
const mkItem = (invoice: string, enrollment: string, amount: number, description: string) =>
  id(`INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, description) VALUES ($1, 'package_fee', $3, $2, '${fee}', $4)`, [invoice, enrollment, amount, description]);
const submit = (student: string, amount: string, ref: string, branch = b1, bankAccountId = bank1) =>
  svc.submitPayment({ studentId: student, branchId: branch, paymentMethodId: bankMethod, bankAccountId, slipFileId: slip, amount, referenceNo: ref, submittedBy: staff });
const setSubmitted = (paymentId: string, at: string) => q(`UPDATE payment SET submitted_at = $2 WHERE id = $1`, [paymentId, at]);

// S1 owes two invoices in Branch 1: the later one has a discount on its first item.
const invA = await mkInvoice(s1, b1, "2027-03-01", 2700, 300);
const itemA = await mkItem(invA, e1, 2000, "Term 1 package");
const itemB = await mkItem(invA, e1, 1000, "Books");
await id(`INSERT INTO invoice_item (invoice_id, kind, amount, applies_to_item_id) VALUES ($1, 'discount', -300, $2)`, [invA, itemA]);
const invB = await mkInvoice(s1, b1, "2027-02-01", 1000);
const itemC = await mkItem(invB, e1, 1000, "Registration");
// S2: one invoice, paid and then one paid and voided.
const invC = await mkInvoice(s2, b1, "2027-04-01", 500);
await mkItem(invC, e2, 500, "Term 2 package");
const invD = await mkInvoice(s2, b1, "2027-05-01", 400);
await mkItem(invD, e2, 400, "Term 3 package");
// S3 has a paid-up invoice in Kandy, which does not make it a cash customer.
await mkInvoice(s3, b2, "2027-01-01", 100, 0, "paid");

const p1 = await submit(s1, "1000.00", "REF-1");
const p2 = await submit(s2, "500.00", "REF_2");
const p3 = await submit(s3, "200.00", "REF-3", b2, bank2);
const p4 = await submit(s2, "400.00", "REF-4");
const p5 = await submit(s3, "50.00", "REF-5");
await svc.verifyPayment({ paymentId: p2.id, verifiedBy: staff });
await svc.verifyPayment({ paymentId: p4.id, verifiedBy: staff });
await svc.voidPayment({ paymentId: p4.id, voidedBy: staff, reason: "Bounced" });
await svc.rejectPayment({ paymentId: p3.id, rejectedBy: staff, reason: "Wrong account" });
// 2026-12-10 19:00 UTC is already 11 December in Colombo.
await setSubmitted(p1.id, "2026-12-10T19:00:00Z");
await setSubmitted(p2.id, "2026-11-01T05:00:00Z");
await setSubmitted(p3.id, "2026-11-02T05:00:00Z");
await setSubmitted(p4.id, "2026-11-03T05:00:00Z");
await setSubmitted(p5.id, "2026-12-12T05:00:00Z");

const ids = (r: { payments: { id: string }[] }) => r.payments.map((p) => p.id);

describe("The register", () => {
  test("defaults to every status, newest submission first, with counts and a total", async () => {
    const r = await svc.list({ scope: "all" });
    eq(ids(r), [p5.id, p1.id, p4.id, p3.id, p2.id]);
    eq(r.total, 5);
    eq(r.counts, { pending_verification: 2, verified: 1, rejected: 1, voided: 1 });
  });

  test("a status filter narrows the rows and the total, never the counts", async () => {
    const r = await svc.list({ scope: "all", status: "pending_verification" });
    eq(ids(r), [p5.id, p1.id]);
    eq(r.total, 2);
    eq(r.counts, { pending_verification: 2, verified: 1, rejected: 1, voided: 1 });
  });

  test("a branch scope hides other branches, in rows and counts", async () => {
    const r = await svc.list({ scope: [b1] });
    eq(ids(r), [p5.id, p1.id, p4.id, p2.id]);
    eq(r.counts, { pending_verification: 2, verified: 1, rejected: 0, voided: 1 });
    eq(ids(await svc.list({ scope: [b2] })), [p3.id]);
  });

  test("a caller with no branch sees nothing", async () => {
    eq(await svc.list({ scope: [] }), { payments: [], total: 0, counts: { pending_verification: 0, verified: 0, rejected: 0, voided: 0 } });
  });

  test("a branch filter inside the scope; a branch outside it finds nothing", async () => {
    eq(ids(await svc.list({ scope: "all", branchId: b2 })), [p3.id]);
    eq(ids(await svc.list({ scope: [b1], branchId: b2 })), []);
  });

  test("filters by payment method", async () => {
    const cash = String((await q(`SELECT id FROM payment_method WHERE type = 'cash'`))[0]!.id);
    eq(ids(await svc.list({ scope: "all", methodId: cash })), []);
    eq((await svc.list({ scope: "all", methodId: bankMethod })).total, 5);
  });

  test("searches student name, student number and reference", async () => {
    eq(ids(await svc.list({ scope: "all", search: "perera" })), [p1.id]);
    eq(ids(await svc.list({ scope: "all", search: "S3" })), [p5.id, p3.id]);
    eq(ids(await svc.list({ scope: "all", search: "REF-4" })), [p4.id]);
    eq((await svc.list({ scope: "all", search: "  perera  " })).total, 1);
  });

  test("searches the receipt number, including the number of a voided payment's receipt", async () => {
    const no = async (paymentId: string) => String((await q(`SELECT receipt_no FROM receipt WHERE payment_id = $1`, [paymentId]))[0]!.receipt_no);
    const [r2, r4] = [await no(p2.id), await no(p4.id)];
    eq(ids(await svc.list({ scope: "all", search: r2 })), [p2.id]);
    eq(ids(await svc.list({ scope: "all", search: r4.toLowerCase() })), [p4.id]);
    eq(ids(await svc.list({ scope: "all", search: r4, status: "voided" })), [p4.id]);
    eq(ids(await svc.list({ scope: "all", search: r4, status: "verified" })), []);
    // the counts follow the receipt search too, and a branch scope still hides what is outside it
    eq((await svc.list({ scope: "all", search: r4 })).counts, { pending_verification: 0, verified: 0, rejected: 0, voided: 1 });
    eq(ids(await svc.list({ scope: [b2], search: r2 })), []);
    // a receipt number with letters (a branch prefix) is found whatever the case typed
    await q(`UPDATE receipt SET receipt_no = 'Kdy-000777' WHERE payment_id = $1`, [p2.id]);
    eq(ids(await svc.list({ scope: "all", search: "KDY-0007" })), [p2.id]);
    eq(ids(await svc.list({ scope: "all", search: "kdy-000777" })), [p2.id]);
    await q(`UPDATE receipt SET receipt_no = $2 WHERE payment_id = $1`, [p2.id, r2]);
    // one payment with two receipts is still one row
    eq((await svc.list({ scope: "all", search: r2.slice(0, 3) })).payments.filter((p) => p.id === p2.id).length, 1);
  });

  test("% and _ in a search are plain characters", async () => {
    eq(ids(await svc.list({ scope: "all", search: "100%" })), [p4.id, p2.id]);
    eq(ids(await svc.list({ scope: "all", search: "%" })), [p4.id, p2.id]);
    eq(ids(await svc.list({ scope: "all", search: "REF_" })), [p2.id]);
    eq(ids(await svc.list({ scope: "all", search: "_" })), [p2.id]);
  });

  test("counts follow the search, so a tab never promises rows the search hides", async () => {
    const r = await svc.list({ scope: "all", search: "perera" });
    eq(r.counts, { pending_verification: 1, verified: 0, rejected: 0, voided: 0 });
  });

  test("the date range reads days in the organization's time zone", async () => {
    eq(ids(await svc.list({ scope: "all", from: "2026-12-11", to: "2026-12-11" })), [p1.id]);
    eq(ids(await svc.list({ scope: "all", from: "2026-12-10", to: "2026-12-10" })), []);
    eq(ids(await svc.list({ scope: "all", from: "2026-12-12" })), [p5.id]);
    eq(ids(await svc.list({ scope: "all", to: "2026-11-02" })), [p3.id, p2.id]);
  });

  test("a malformed day is invalid_input", () => fails("invalid_input", () => svc.list({ scope: "all", from: "12/11/2026" })));
  test("a day that is not on the calendar is invalid_input, for either end", async () => {
    await fails("invalid_input", () => svc.list({ scope: "all", from: "2026-02-31" }));
    await fails("invalid_input", () => svc.list({ scope: "all", to: "2026-13-01" }));
    eq((await svc.list({ scope: "all", from: "2028-02-29", to: "2028-02-29" })).total, 0);
  });

  test("pages by limit and offset, with the total of the whole filter", async () => {
    const first = await svc.list({ scope: "all", limit: 2 });
    const second = await svc.list({ scope: "all", limit: 2, offset: 2 });
    eq([ids(first), first.total], [[p5.id, p1.id], 5]);
    eq(ids(second), [p4.id, p3.id]);
    eq((await svc.list({ scope: "all", limit: 500 })).payments.length, 5);
    eq((await svc.list({ scope: "all", limit: 0 })).payments.length, 1);
  });

  test("a row carries the names and details the screen shows", async () => {
    const r = await svc.list({ scope: "all" });
    const row = (pid: string) => r.payments.find((p) => p.id === pid)!;
    eq(
      [row(p1.id).studentName, row(p1.id).studentNo, row(p1.id).branchName, row(p1.id).methodType, row(p1.id).bankName, row(p1.id).bankAccountEnd, row(p1.id).hasSlip, row(p1.id).receiptNo, row(p1.id).amount],
      ["Nimal Perera", "S1", "Main", "bank_transfer", "BOC", "7890", true, null, "1000.00"],
    );
    eq(row(p3.id).rejectionReason, "Wrong account");
    eq(row(p4.id).voidReason, "Bounced");
  });

  test("a verified payment shows its active receipt number; a voided one shows none", async () => {
    const r = await svc.list({ scope: "all" });
    eq(typeof r.payments.find((p) => p.id === p2.id)!.receiptNo, "string");
    eq(r.payments.find((p) => p.id === p4.id)!.receiptNo, null);
  });
});

describe("One payment", () => {
  test("a pending payment has no allocations or receipts", async () => {
    const d = await svc.detail(p1.id);
    eq([d.payment.id, d.allocations, d.receipts, d.slip, d.submittedByName, d.verifiedByName], [p1.id, [], [], { id: slip, mimeType: "image/jpeg", sizeBytes: 1000 }, "Nadeesha", null]);
  });

  test("a verified payment lists its allocations and its receipt", async () => {
    const d = await svc.detail(p2.id);
    eq(d.allocations.map((a) => [a.invoiceId, a.amount, a.itemDescription, a.reversedAt]), [[invC, "500.00", "Term 2 package", null]]);
    eq(d.receipts.map((r) => r.status), ["issued"]);
    eq(d.verifiedByName, "Nadeesha");
  });

  test("a voided payment keeps its reversed allocations and its void receipt", async () => {
    const d = await svc.detail(p4.id);
    eq(d.allocations.length, 1);
    eq(d.allocations[0]!.reversedAt === null, false);
    eq(d.receipts.map((r) => r.status), ["void"]);
    eq(d.voidedByName, "Nadeesha");
  });

  test("an unknown payment is not_found", () => fails("not_found", () => svc.detail("00000000-0000-4000-8000-000000000000")));
});

describe("The allocator's open items", () => {
  test("lists open invoices and payable items with net outstanding, and the default split", async () => {
    const r = await svc.openItemsOf(p1.id);
    eq(r.payment, { id: p1.id, amount: "1000.00", studentId: s1, branchId: b1 });
    eq(r.invoices.map((i) => i.id).sort(), [invA, invB].sort());
    eq(
      r.items.map((i) => [i.itemId, i.outstanding, i.description]).sort(),
      [
        [itemA, "1700.00", "Term 1 package"],
        [itemB, "1000.00", "Books"],
        [itemC, "1000.00", "Registration"],
      ].sort(),
    );
    // The earlier due date is filled first (E7).
    eq(r.defaultSplit, { allocations: [{ invoiceId: invB, invoiceItemId: itemC, amount: "1000.00" }], unallocated: "0.00" });
  });

  test("money with nowhere to go is reported, not hidden", async () => {
    const r = await svc.openItemsOf(p5.id);
    eq(r.items, []);
    eq(r.defaultSplit!.unallocated, "50.00");
  });

  test("a payment that is not pending has nothing to allocate", () => fails("payment_not_pending", () => svc.openItemsOf(p2.id)));
  test("an unknown payment is not_found", () => fails("not_found", () => svc.openItemsOf("00000000-0000-4000-8000-000000000000")));

  test("the read takes no part in verification: the real verify still gives the same split", async () => {
    const before = await svc.openItemsOf(p1.id);
    await svc.verifyPayment({ paymentId: p1.id, verifiedBy: staff });
    const rows = await q(`SELECT invoice_item_id, amount FROM payment_allocation WHERE payment_id = $1`, [p1.id]);
    eq(rows.map((r) => [r.invoice_item_id, r.amount]), before.defaultSplit!.allocations.map((a) => [a.invoiceItemId, a.amount]));
  });
});

describe("Cash entry's reads", () => {
  test("open items for a student and branch, with the default split of an amount", async () => {
    const r = await svc.openItemsFor({ studentId: s2, branchId: b1, amount: "300.00" });
    eq(r.invoices.map((i) => i.id), [invD]);
    eq(r.defaultSplit!.allocations.map((a) => a.amount), ["300.00"]);
    eq((await svc.openItemsFor({ studentId: s2, branchId: b1 })).defaultSplit, null);
  });

  test("another branch's invoices are not offered", async () => {
    eq((await svc.openItemsFor({ studentId: s2, branchId: b2 })).items, []);
  });

  test("a bad or non-positive amount is invalid_input", async () => {
    await fails("invalid_input", () => svc.openItemsFor({ studentId: s2, branchId: b1, amount: "abc" }));
    await fails("invalid_input", () => svc.openItemsFor({ studentId: s2, branchId: b1, amount: "0.00" }));
  });

  test("the picker finds students with an open invoice in the caller's branches", async () => {
    // S1 still owes invA after p1; S2 has invD; S3's only invoice is paid.
    eq((await svc.cashStudents({ scope: "all", search: "s" })).students, []); // one character is too short
    const r = await svc.cashStudents({ scope: "all", search: "S1" });
    eq(r.students.map((s) => [s.studentNo, s.branchName, s.openInvoices]), [["S1", "Main", 1]]);
    eq((await svc.cashStudents({ scope: "all", search: "Sunil" })).students, []);
  });

  test("the picker respects the scope and escapes the search", async () => {
    eq((await svc.cashStudents({ scope: [b2], search: "Nimal" })).students, []);
    eq((await svc.cashStudents({ scope: [], search: "Nimal" })).students, []);
    eq((await svc.cashStudents({ scope: "all", search: "100%" })).students.map((s) => s.studentNo), ["S2"]);
    eq((await svc.cashStudents({ scope: "all", search: "__" })).students, []);
  });

  test("the picker's limit is capped", async () => {
    eq((await svc.cashStudents({ scope: "all", search: "ma" })).students.length, 2);
    eq((await svc.cashStudents({ scope: "all", search: "ma", limit: 1 })).students.length, 1);
  });
});

describe("Options", () => {
  test("every active method, every active account and every branch for an all-branches caller", async () => {
    const o = await svc.options({ scope: "all" });
    eq(o.bankAccounts.map((a) => [a.bankName, a.accountEnd]), [["BOC", "7890"], ["Sampath", "7766"]]);
    eq(o.branches.map((b) => b.name), ["Kandy", "Main"]);
    eq(o.methods.some((m) => m.type === "cash"), true);
    await q(`INSERT INTO payment_method (organization_id, type, label, is_active) VALUES ((SELECT id FROM organization), 'gateway', 'Retired gateway', false)`);
    eq((await svc.options({ scope: "all" })).methods.some((m) => m.label === "Retired gateway"), false);
  });

  test("a branch scope trims accounts and branches", async () => {
    const o = await svc.options({ scope: [b2] });
    eq(o.bankAccounts.map((a) => a.bankName), ["Sampath"]);
    eq(o.branches.map((b) => b.name), ["Kandy"]);
    eq(await svc.options({ scope: [] }), { methods: [], bankAccounts: [], branches: [] });
  });
});

describe("Limits", () => {
  test("a search longer than 100 characters is cut to 100", async () => {
    await q(`UPDATE payment SET reference_no = $2 WHERE id = $1`, [p5.id, "R".repeat(110)]);
    eq(ids(await svc.list({ scope: "all", search: "R".repeat(100) + "X" })), [p5.id]);
  });

  test("a page never holds more than 100 payments", async () => {
    for (let i = 0; i < 101; i++) await submit(s3, "1.00", `BULK-${i}`);
    const r = await svc.list({ scope: "all", limit: 500 });
    eq([r.payments.length, r.total], [100, 106]);
  });

  test("the cash picker never returns more than 20 students", async () => {
    for (let i = 0; i < 25; i++) {
      const st = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1, $2, '2014-05-01')`, [`BK${i}`, `Bulk Student ${i}`]);
      await mkInvoice(st, b1, "2027-06-01", 100);
    }
    eq((await svc.cashStudents({ scope: "all", search: "Bulk", limit: 500 })).students.length, 20);
  });
});
