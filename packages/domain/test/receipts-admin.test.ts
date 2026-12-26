/** Receipts for the admin screens: scope, filters, the summary, what a receipt says when issued and after its payment is voided, and the signature check. */
import { afterAll, describe, test } from "bun:test";
import { createPaymentService, createReceiptAdminService, hmacSigner } from "../src";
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

const receipts = createReceiptAdminService(db);
await q(`UPDATE branch SET name = 'Colombo', address = '12 Galle Road', phone = '011 234 5678' WHERE id = $1`, [b1]);
await q(`UPDATE organization SET name = 'Test Institute'`);
await q(`UPDATE student SET full_name = 'Kamal 100% Silva' WHERE id = $1`, [s2]);
const approve = async (p: string) => {
  const { defaultSplit } = await svc.openItemsOf(p);
  return (await svc.verifyPayment({ paymentId: p, verifiedBy: staff, allocations: defaultSplit?.allocations })).receipt;
};
const r1 = await approve(p1.id);
const r2 = await approve(p2.id);
const r4 = await approve(p4.id);
await svc.voidPayment({ paymentId: p4.id, voidedBy: staff, reason: "Entered twice" });
// Issue times are set after signing: they are not part of what is signed.
const issued = (receiptId: string, at: string) => q(`UPDATE receipt SET issued_at = $2 WHERE id = $1`, [receiptId, at]);
await issued(r1.id, "2027-01-31T18:45:00Z"); // 1 February in Colombo
await issued(r2.id, "2027-02-10T06:00:00Z");
await issued(r4.id, "2027-02-11T06:00:00Z");

const list = (extra: Partial<Parameters<typeof receipts.list>[0]> = {}) => receipts.list({ scope: "all", ...extra });
const numbers = async (extra: Partial<Parameters<typeof receipts.list>[0]> = {}) => (await list(extra)).receipts.map((r) => r.id);

describe("receipt reads", () => {
  test("lists newest first with what each was for, and sums what is in force", async () => {
    const d = await list();
    eq(d.receipts.map((r) => r.id), [r4.id, r2.id, r1.id]);
    eq([d.total, d.summary], [3, { total: 3, issued: 2, voided: 1, issuedValue: "1500.00" }]);
    const first = d.receipts[2]!;
    eq([first.receiptNo, first.status, first.studentName, first.studentNo, first.branchName, first.amount, first.methodType, first.referenceNo], [r1.receiptNo, "issued", "Nimal Perera", "S1", "Colombo", "1000.00", "bank_transfer", "REF-1"]);
    eq(d.timeZone, "Asia/Colombo");
  });

  test("searches number, student and reference, with % and _ as themselves", async () => {
    eq(await numbers({ search: r1.receiptNo }), [r1.id]);
    eq(await numbers({ search: "nimal" }), [r1.id]);
    eq(await numbers({ search: "s2" }), [r4.id, r2.id]);
    eq(await numbers({ search: "REF-4" }), [r4.id]);
    eq(await numbers({ search: "REF_" }), [r2.id]);
    eq(await numbers({ search: "100%" }), [r4.id, r2.id]);
    eq(await numbers({ search: "%" }), [r4.id, r2.id]);
  });

  test("status and search narrow the rows, not the summary; branch and date narrow both", async () => {
    const byStatus = await list({ status: "void" });
    eq([byStatus.receipts.map((r) => r.id), byStatus.total, byStatus.summary.total], [[r4.id], 1, 3]);
    eq((await list({ search: "nimal" })).summary.total, 3);
    const day = await list({ from: "2027-02-01", to: "2027-02-10" });
    eq([day.receipts.map((r) => r.id), day.summary], [[r2.id, r1.id], { total: 2, issued: 2, voided: 0, issuedValue: "1500.00" }]);
    eq(await numbers({ to: "2027-01-31" }), []);
    eq(await numbers({ from: "2027-02-02" }), [r4.id, r2.id]);
    eq((await list({ branchId: b2 })).summary, { total: 0, issued: 0, voided: 0, issuedValue: "0.00" });
    eq(await numbers({ branchId: b1 }), [r4.id, r2.id, r1.id]);
    await fails("invalid_input", () => list({ from: "2027-02-30" }));
    await fails("invalid_input", () => list({ to: "soon" }));
  });

  test("pages, and never leaves the caller's branches", async () => {
    eq([await numbers({ limit: 1, offset: 1 }), (await list({ limit: 1 })).total], [[r2.id], 3]);
    const kandy = await list({ scope: [b2] });
    eq([kandy.receipts, kandy.total, kandy.summary.total, kandy.branches.map((b) => b.name)], [[], 0, 0, ["Kandy"]]);
    eq(await numbers({ scope: [b2], branchId: b1 }), []);
    eq((await list({ scope: [b1] })).total, 3);
  });

  test("a receipt says who paid what for which lines, and a void one still does", async () => {
    const d = await receipts.detail(r1.id);
    eq([d.organizationName, d.branchName, d.branchAddress, d.branchPhone], ["Test Institute", "Colombo", "12 Galle Road", "011 234 5678"]);
    eq([d.studentName, d.amount, d.methodType, d.bankName, d.referenceNo, d.verifiedByName, d.paymentId], ["Nimal Perera", "1000.00", "bank_transfer", "BOC", "REF-1", "Nadeesha", p1.id]);
    eq(d.lines.map((l) => [l.description, l.amount, l.dueDate]), [["Registration", "1000.00", "2027-02-01"]]);
    const gone = await receipts.detail(r4.id);
    eq([gone.status, gone.voidReason, gone.voidedAt !== null], ["void", "Entered twice", true]);
    eq(gone.lines.map((l) => [l.description, l.amount]), [["Term 3 package", "400.00"]]);
    await fails("not_found", () => receipts.detail("00000000-0000-4000-8000-000000000000"));
  });

  test("is found by its payment, and reports its branch before anything is read", async () => {
    eq(await receipts.locate({ paymentId: p1.id }), { id: r1.id, branchId: b1 });
    eq(await receipts.locate({ id: r4.id }), { id: r4.id, branchId: b1 });
    await fails("not_found", () => receipts.locate({ paymentId: p3.id }));
    await fails("not_found", () => receipts.codeOf("00000000-0000-4000-8000-000000000000"));
  });

  test("the signature check holds for an issued receipt and fails when the data or the key changed", async () => {
    const code = await receipts.codeOf(r1.id);
    eq((await svc.checkReceipt(code)).valid, true);
    eq(await svc.checkReceipt(await receipts.codeOf(r4.id)), { valid: false, reason: "void" });
    eq(await createPaymentService(db, { signer: hmacSigner("another") }).checkReceipt(code), { valid: false, reason: "bad_signature" });
    await q(`SET session_replication_role = replica`);
    await q(`UPDATE payment SET amount = 999 WHERE id = $1`, [p1.id]);
    eq(await svc.checkReceipt(code), { valid: false, reason: "tampered" });
    await q(`UPDATE payment SET amount = 1000 WHERE id = $1`, [p1.id]);
    await q(`SET session_replication_role = DEFAULT`);
  });

  test("the account is the person's own name and contacts", async () => {
    eq(await receipts.account(staff), { name: "Nadeesha", email: "staff@example.com", phone: null });
    await fails("not_found", () => receipts.account("00000000-0000-4000-8000-000000000000"));
  });
});
