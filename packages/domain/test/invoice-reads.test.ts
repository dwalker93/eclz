/**
 * The admin invoices screen: the register (scope, filters, counts, paging), one invoice with its items, installments and the payments that settled it,
 * and the two corrections an issued invoice allows.
 */
import { afterAll, describe, test } from "bun:test";
import { createInvoiceAdminService, createPaymentService, hmacSigner } from "../src";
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
const slip = await id(`INSERT INTO file (storage_key, mime_type, size_bytes) VALUES ('slips/1.jpg', 'image/jpeg', 1000)`);
const LONG = `${"L".repeat(100)}tail`;
const s1 = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S1', 'Nimal Perera', '2014-05-01')`);
const s2 = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S2', 'Kamal 100% Silva', '2013-02-01')`);
const s3 = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S3', 'Sunil Fernando', '2012-02-01')`);
const s4 = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S4', $1, '2011-02-01')`, [LONG]);
const subj = await id(`INSERT INTO subject (name) VALUES ('Science')`);
const course = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode) VALUES ($1, $2, 'Grade 6 Science', 'class', 'scheduled')`, [subj, b1]);
const fee = await id(`INSERT INTO fee_structure (branch_id, course_id, name, billing_type) VALUES ($1, $2, 'Package', 'one_time_package')`, [b1, course]);
const enr = (student: string) => id(`INSERT INTO enrollment (course_id, student_id, fee_structure_id) VALUES ($1, $2, $3)`, [course, student, fee]);
const [e1, e2] = [await enr(s1), await enr(s2)];

const payments = createPaymentService(db, { signer: hmacSigner("test-secret") });
const svc = createInvoiceAdminService(db);

const mkInvoice = (student: string, branch: string, issued: string, due: string, total: number, discount = 0, status = "pending") =>
  id(`INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, discount_total, total, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [student, branch, issued, due, total + discount, discount, total, status]);
const mkItem = (invoice: string, enrollment: string, amount: number, description: string) =>
  id(`INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, description) VALUES ($1, 'package_fee', $3, $2, '${fee}', $4)`, [invoice, enrollment, amount, description]);
const submit = (student: string, amount: string, ref: string) =>
  payments.submitPayment({ studentId: student, branchId: b1, paymentMethodId: bankMethod, bankAccountId: bank1, slipFileId: slip, amount, referenceNo: ref, submittedBy: staff });

// S1: invoice A has a discount and two installments; B is settled by one payment; F was cancelled.
const invA = await mkInvoice(s1, b1, "2026-11-10", "2027-03-01", 2700, 300);
const itemA = await mkItem(invA, e1, 2000, "Term 1 package");
const itemB = await mkItem(invA, e1, 1000, "Books");
const discount = await id(`INSERT INTO invoice_item (invoice_id, kind, amount, applies_to_item_id, description) VALUES ($1, 'discount', -300, $2, 'Sibling discount')`, [invA, itemA]);
await q(`INSERT INTO invoice_installment (invoice_id, seq, due_date, amount) VALUES ($1, 1, '2027-01-01', 1350), ($1, 2, '2027-03-01', 1350)`, [invA]);
const invB = await mkInvoice(s1, b1, "2026-12-01", "2027-02-01", 1000);
await mkItem(invB, e1, 1000, "Registration");
const invF = await mkInvoice(s1, b1, "2026-09-01", "2026-10-01", 800, 0, "cancelled");
// S2: C was paid and the payment voided; D is overdue.
const invC = await mkInvoice(s2, b1, "2026-12-05", "2027-04-01", 500);
const itemC = await mkItem(invC, e2, 500, "Term 2 package");
const invD = await mkInvoice(s2, b1, "2026-12-06", "2026-12-20", 400, 0, "overdue");
await mkItem(invD, e2, 400, "Term 3 package");
// S3 has a paid-up invoice in Kandy; S4's name is longer than a search may be.
const invE = await mkInvoice(s3, b2, "2026-10-01", "2027-01-01", 100, 0, "paid");
const invH = await mkInvoice(s4, b1, "2026-08-01", "2026-09-01", 50);

const p1 = await submit(s1, "1000.00", "REF-1");
const p6 = await submit(s1, "600.00", "REF-6");
const p7 = await submit(s1, "100.00", "REF-7");
const p2 = await submit(s2, "500.00", "REF-2");
await payments.verifyPayment({ paymentId: p1.id, verifiedBy: staff });
await payments.verifyPayment({ paymentId: p6.id, verifiedBy: staff });
await payments.verifyPayment({ paymentId: p7.id, verifiedBy: staff });
await q(`UPDATE payment SET submitted_at = '2026-12-12T05:00:00Z' WHERE id = $1`, [p7.id]);
await q(`UPDATE payment SET submitted_at = '2026-12-10T05:00:00Z' WHERE id = $1`, [p6.id]);
await payments.verifyPayment({ paymentId: p2.id, verifiedBy: staff, allocations: [{ invoiceItemId: itemC, amount: "500.00" }] });
await payments.voidPayment({ paymentId: p2.id, voidedBy: staff, reason: "Bounced" });

// The voided payment was later given a second (also void) receipt: a payment's receipts are listed oldest first.
await q(
  `INSERT INTO receipt (payment_id, branch_id, receipt_no, verification_code, content_hash, signature, signed_at, issued_at, status) VALUES ($1, $2, 'X-LATER', 'verify-later', 'h', 's', now(), '2099-01-01T00:00:00Z', 'void')`,
  [p2.id, b1]
);

const ids = (r: { invoices: { id: string }[] }) => r.invoices.map((i) => i.id);

describe("The register", () => {
  test("defaults to every status, newest issue first, with a total", async () => {
    const r = await svc.list({ scope: "all" });
    eq(ids(r), [invD, invC, invB, invA, invE, invF, invH]);
    eq(r.total, 7);
  });

  test("counts per status, with every status present", async () => {
    eq((await svc.list({ scope: "all" })).counts, { pending: 2, partial: 1, paid: 2, overdue: 1, waived: 0, cancelled: 1 });
  });

  test("a status filter narrows rows and total, never the counts", async () => {
    const r = await svc.list({ scope: "all", status: "paid" });
    eq(ids(r), [invB, invE]);
    eq(r.total, 2);
    eq(r.counts, { pending: 2, partial: 1, paid: 2, overdue: 1, waived: 0, cancelled: 1 });
  });

  test("each row carries the student, branch and the balance", async () => {
    const r = await svc.list({ scope: "all" });
    const a = r.invoices.find((i) => i.id === invA)!;
    eq([a.studentNo, a.studentName, a.branchName, a.total, a.amountPaid, a.balance, a.status], ["S1", "Nimal Perera", String((await q(`SELECT name FROM branch WHERE id = $1`, [b1]))[0]!.name), "2700.00", "700.00", "2000.00", "partial"]);
    eq(r.invoices.find((i) => i.id === invB)!.balance, "0.00");
  });

  test("a cancelled invoice owes nothing; a voided payment gives the balance back", async () => {
    const r = await svc.list({ scope: "all" });
    eq(r.invoices.find((i) => i.id === invF)!.balance, "0.00");
    eq(r.invoices.find((i) => i.id === invC)!.balance, "500.00");
  });

  test("a branch scope hides other branches, in rows and counts", async () => {
    const r = await svc.list({ scope: [b1] });
    eq(ids(r), [invD, invC, invB, invA, invF, invH]);
    eq(r.counts, { pending: 2, partial: 1, paid: 1, overdue: 1, waived: 0, cancelled: 1 });
    eq(ids(await svc.list({ scope: [b2] })), [invE]);
  });

  test("a caller with no branch sees nothing", async () => {
    eq(await svc.list({ scope: [] }), { invoices: [], total: 0, counts: { pending: 0, partial: 0, paid: 0, overdue: 0, waived: 0, cancelled: 0 } });
  });

  test("a branch filter inside the scope; a branch outside it finds nothing", async () => {
    eq(ids(await svc.list({ scope: "all", branchId: b2 })), [invE]);
    eq(ids(await svc.list({ scope: [b1], branchId: b2 })), []);
  });

  test("searches student name and number, not case-sensitively, and trims", async () => {
    eq(ids(await svc.list({ scope: "all", search: "perera" })), [invB, invA, invF]);
    eq(ids(await svc.list({ scope: "all", search: "s3" })), [invE]);
    eq((await svc.list({ scope: "all", search: "  perera  " })).total, 3);
  });

  test("% and _ in a search are plain characters", async () => {
    eq(ids(await svc.list({ scope: "all", search: "100%" })), [invD, invC]);
    eq(ids(await svc.list({ scope: "all", search: "%" })), [invD, invC]);
    eq(ids(await svc.list({ scope: "all", search: "_" })), []);
  });

  test("a search is cut at 100 characters", async () => {
    eq(ids(await svc.list({ scope: "all", search: `${"L".repeat(100)}zzz` })), [invH]);
  });

  test("counts follow the search, so a tab never promises rows the search hides", async () => {
    eq((await svc.list({ scope: "all", search: "perera" })).counts, { pending: 0, partial: 1, paid: 1, overdue: 0, waived: 0, cancelled: 1 });
  });

  test("issue and due days are inclusive", async () => {
    eq(ids(await svc.list({ scope: "all", issuedFrom: "2026-12-05", issuedTo: "2026-12-06" })), [invD, invC]);
    eq(ids(await svc.list({ scope: "all", issuedFrom: "2026-12-06" })), [invD]);
    eq(ids(await svc.list({ scope: "all", issuedTo: "2026-09-01" })), [invF, invH]);
    eq(ids(await svc.list({ scope: "all", dueFrom: "2027-03-01", dueTo: "2027-04-01" })), [invC, invA]);
    eq(ids(await svc.list({ scope: "all", dueTo: "2026-10-01" })), [invF, invH]);
    eq(ids(await svc.list({ scope: "all", dueFrom: "2027-04-02" })), []);
  });

  test("a day that is not a calendar day is refused", async () => {
    for (const bad of [{ issuedFrom: "2026-02-30" }, { issuedTo: "x" }, { dueFrom: "2026-13-01" }, { dueTo: "2026-1-1" }])
      await fails("invalid_input", () => svc.list({ scope: "all", ...bad }));
  });

  test("pages by limit and offset; the limit stays between 1 and 100", async () => {
    eq(ids(await svc.list({ scope: "all", limit: 2 })), [invD, invC]);
    eq(ids(await svc.list({ scope: "all", limit: 2, offset: 2 })), [invB, invA]);
    eq((await svc.list({ scope: "all", limit: 2, offset: 6 })).invoices.length, 1);
    eq((await svc.list({ scope: "all", limit: 0 })).invoices.length, 1);
    eq((await svc.list({ scope: "all", limit: 2, offset: 2 })).total, 7);
    eq((await svc.list({ scope: "all", offset: -5 })).invoices.length, 7);
  });
});

describe("One invoice", () => {
  test("carries the student, branch, balance and the totals", async () => {
    const d = await svc.detail(invA);
    eq([d.invoice.studentName, d.invoice.studentNo, d.invoice.subtotal, d.invoice.discountTotal, d.invoice.total, d.invoice.amountPaid, d.invoice.balance, d.invoice.status], ["Nimal Perera", "S1", "3000.00", "300.00", "2700.00", "700.00", "2000.00", "partial"]);
  });

  test("lists every item with its course, the discount pointing at the item it reduces", async () => {
    const d = await svc.detail(invA);
    eq(d.items.map((i) => [i.id, i.kind, i.amount, i.appliesToItemId, i.courseName]), [
      [itemA, "package_fee", "2000.00", null, "Grade 6 Science"],
      [itemB, "package_fee", "1000.00", null, "Grade 6 Science"],
      [discount, "discount", "-300.00", itemA, null],
    ]);
    eq(d.items.every((i) => i.cancelledAt === null), true);
  });

  test("lists installments in order with what each has paid", async () => {
    const d = await svc.detail(invA);
    eq(d.installments.map((i) => [i.seq, i.dueDate, i.amount, i.amountPaid, i.status]), [
      [1, "2027-01-01", "1350.00", "700.00", "partial"],
      [2, "2027-03-01", "1350.00", "0.00", "pending"],
    ]);
    eq((await svc.detail(invB)).installments, []);
  });

  test("lists the payments that settled it, with the receipt of each", async () => {
    const d = await svc.detail(invB);
    eq(d.payments.map((p) => [p.id, p.referenceNo, p.amount, p.status, p.allocated, p.reversed, p.receipts.map((r) => r.status)]), [[p1.id, "REF-1", "1000.00", "verified", "1000.00", "0.00", ["issued"]]]);
    eq(d.payments[0]!.receipts[0]!.receiptNo.length > 0, true);
    eq(Object.keys(d.payments[0]!.receipts[0]!).sort(), ["id", "issuedAt", "receiptNo", "status"]);
  });

  test("a voided payment stays in the history: reversed, not allocated, its receipt void", async () => {
    const d = await svc.detail(invC);
    eq(d.payments.map((p) => [p.id, p.status, p.allocated, p.reversed, p.receipts.map((r) => r.status)]), [[p2.id, "voided", "0.00", "500.00", ["void", "void"]]]);
    eq(d.payments[0]!.receipts.map((r) => r.receiptNo).at(-1), "X-LATER");
  });

  test("a partly paid invoice lists its payments oldest first, with what each put on it", async () => {
    const d = await svc.detail(invA);
    eq(d.payments.map((p) => [p.id, p.amount, p.allocated]), [[p6.id, "600.00", "600.00"], [p7.id, "100.00", "100.00"]]);
    eq(d.payments.map((p) => p.receipts.length), [1, 1]);
    eq(new Set(d.payments.flatMap((p) => p.receipts.map((r) => r.id))).size, 2);
    eq(d.payments.map((p) => [p.methodName.length > 0, p.methodType, p.verifiedAt !== null, p.submittedAt !== null]), [[true, "bank_transfer", true, true], [true, "bank_transfer", true, true]]);
  });

  test("an invoice nobody paid has no payments; a missing one is not found", async () => {
    eq((await svc.detail(invD)).payments, []);
    await fails("not_found", () => svc.detail("00000000-0000-0000-0000-000000000000"));
  });

  test("a cancelled invoice reads as owing nothing", async () => {
    eq((await svc.detail(invF)).invoice.balance, "0.00");
  });
});

describe("The two corrections", () => {
  test("an adjustment raises the total and is audited with its reason", async () => {
    const r = await svc.addLine({ invoiceId: invA, kind: "adjustment", amount: "100.00", description: "Late registration", createdBy: staff, reason: "Late fee" });
    eq(r.invoice.total, "2800.00");
    eq((await svc.detail(invA)).invoice.balance, "2100.00");
    eq((await q(`SELECT action, reason FROM audit_log WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1`, [invA]))[0], { action: "invoice.add_adjustment", reason: "Late fee" });
  });

  test("a discount must name the item it reduces; a blank reason is refused", async () => {
    await fails("invalid_input", () => svc.addLine({ invoiceId: invA, kind: "discount", amount: "-50.00", description: "x", createdBy: staff, reason: "r" }));
    await fails("reason_required", () => svc.addLine({ invoiceId: invA, kind: "adjustment", amount: "10", description: "x", createdBy: staff, reason: "  " }));
  });

  test("an invoice with payments cannot be cancelled; one without can, and is audited", async () => {
    await fails("invoice_has_payments", () => svc.cancel({ invoiceId: invB, cancelledBy: staff, reason: "Mistake" }));
    const r = await svc.cancel({ invoiceId: invD, cancelledBy: staff, reason: "Issued twice" });
    eq(r.status, "cancelled");
    eq((await q(`SELECT action, reason FROM audit_log WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1`, [invD]))[0], { action: "invoice.cancel", reason: "Issued twice" });
    eq((await svc.list({ scope: "all" })).counts.cancelled, 2);
  });
});

describe("Page size", () => {
  test("a page is 20 rows by default and never more than 100", async () => {
    const s5 = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S5', 'Many Invoices', '2010-01-01')`);
    await q(
      `INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, total) SELECT $1, $2, '2025-01-01', '2025-02-01', 10, 10 FROM generate_series(1, 105)`,
      [s5, b1]
    );
    const total = (await svc.list({ scope: "all" })).total;
    eq(total, 112);
    eq((await svc.list({ scope: "all", search: "Many" })).invoices.length, 20);
    eq((await svc.list({ scope: "all", search: "Many", limit: 100 })).invoices.length, 100);
    eq((await svc.list({ scope: "all", search: "Many", limit: 101 })).invoices.length, 100);
    eq((await svc.list({ scope: "all", search: "Many", limit: 500, offset: 100 })).invoices.length, 5);
  });
});
