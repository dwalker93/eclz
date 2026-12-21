/**
 * A response made of several queries (a list and its counts, one record and its parts) is read from one repeatable-read, read-only transaction, so its
 * parts describe the same moment. The SQL a call sends is recorded and checked: the transaction is set up before the first read, every read happens
 * inside it, and it is one transaction.
 */
import { afterAll, describe, test } from "bun:test";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@workspace/db/schema";
import { createAccessControlService, createAttendanceService, createGuardianAdminService, createInvoiceAdminService, createPaymentService, hmacSigner } from "../src";
import { eq } from "./helpers";
import { createScenarioDb } from "./setup";

const { pg, db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'UTC'`);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
const NOW = new Date("2027-03-10T10:00:00Z");
const subj = await id(`INSERT INTO subject (name) VALUES ('Maths')`);
const course = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, delivery_mode) VALUES ($1,$2,'C','class','scheduled',true,'physical')`, [subj, b1]);
const fee = await id(`INSERT INTO fee_structure (branch_id, course_id, name, billing_type) VALUES ($1, $2, 'Package', 'one_time_package')`, [b1, course]);
const student = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S1', 'Nimal', '2014-05-01')`);
await id(`INSERT INTO enrollment (course_id, student_id, fee_structure_id) VALUES ($1, $2, $3)`, [course, student, fee]);
const invoice = await id(`INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, discount_total, total, status) VALUES ($1, $2, '2027-03-01', '2027-03-20', 100, 0, 100, 'pending')`, [student, b1]);
const staff = await id(`INSERT INTO "user" (email) VALUES ('s@example.com')`);
const bankMethod = String((await q(`SELECT id FROM payment_method WHERE type = 'bank_transfer'`))[0]!.id);
const bank = await id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES ($1, 'BOC', 'Test Institute', '1234567890')`, [b1]);
const root = await id(`INSERT INTO "user" (email) VALUES ('root@example.com')`);
await createAccessControlService(db).assignRole({ userId: root, roleName: "root_admin", actor: root });
const parent = await id(`INSERT INTO guardian (full_name, phone) VALUES ('Parent One', '94771110000')`);
await q(`INSERT INTO student_guardian (student_id, guardian_id, is_primary) VALUES ($1, $2, true)`, [student, parent]);
const slip = await id(`INSERT INTO file (storage_key, mime_type, size_bytes) VALUES ('slips/1.jpg', 'image/jpeg', 1000)`);
const payment = (
  await createPaymentService(db, { signer: hmacSigner("s") }).submitPayment({ studentId: student, branchId: b1, paymentMethodId: bankMethod, bankAccountId: bank, slipFileId: slip, amount: "50.00", referenceNo: "R1", submittedBy: staff })
).id;

/** A copy of the database whose SQL is written down, with the number of transactions that were opened. */
function spied() {
  const sqls: string[] = [];
  /** The transaction each statement ran in (0 is outside any), alongside `sqls`. */
  const txs: number[] = [];
  let transactions = 0;
  const spy = (target: any, tx = 0): any =>
    new Proxy(target, {
      get(t, k) {
        const v = t[k];
        if (k === "query") return (text: string, ...a: unknown[]) => (sqls.push(String(text)), txs.push(tx), t.query(text, ...a));
        if (k === "exec") return (text: string, ...a: unknown[]) => (sqls.push(String(text)), txs.push(tx), t.exec(text, ...a));
        if (k === "transaction") return (cb: (tx: unknown) => unknown) => ((transactions += 1), ((id) => t.transaction((inner: unknown) => cb(spy(inner, id))))(transactions));
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
  return { sqls, txs, transactions: () => transactions, db: drizzle(spy(pg), { schema }) as unknown as typeof db };
}

/** What was sent: the position of the SQL that sets the snapshot, and of the first and last read of data. */
function shape(sqls: string[]) {
  const set = sqls.findIndex((t) => /isolation level repeatable read/i.test(t) && /read only/i.test(t));
  const reads = sqls.flatMap((t, i) => (/^\s*select\b/i.test(t) ? [i] : []));
  return { set, first: reads[0] ?? -1, count: reads.length };
}

describe("every multi-query read is one repeatable-read, read-only transaction", () => {
  const cases: [string, (db: any) => Promise<unknown>][] = [
    ["payments.list", (d) => createPaymentService(d, { signer: hmacSigner("s") }).list({ scope: "all" })],
    ["payments.detail", (d) => createPaymentService(d, { signer: hmacSigner("s") }).detail(payment)],
    ["invoices.list", (d) => createInvoiceAdminService(d, { now: () => NOW }).list({ scope: "all" })],
    ["invoices.detail", (d) => createInvoiceAdminService(d, { now: () => NOW }).detail(invoice)],
    ["guardians.detail", (d) => createGuardianAdminService(d).detail({ actor: root, id: parent })],
    ["attendance.listSessions", (d) => createAttendanceService(d, { now: () => NOW }).listSessions({ scope: "all", markScope: "all", tab: "upcoming" })],
  ];
  for (const [name, run] of cases) {
    test(name, async () => {
      const s = spied();
      await run(s.db);
      const sh = shape(s.sqls);
      eq(s.transactions(), 1, `${name}: one transaction`);
      eq(sh.set >= 0, true, `${name}: the snapshot is set`);
      eq(sh.count >= 2, true, `${name}: several reads (${sh.count})`);
      eq(sh.set < sh.first, true, `${name}: the snapshot is set before the first read`);
      // Every read, not only the first, runs in the transaction that set the snapshot.
      const snapshotTx = s.txs[sh.set]!;
      eq(snapshotTx > 0, true, `${name}: the snapshot is set inside a transaction`);
      const readTxs = s.sqls.flatMap((t, i) => (/^\s*select\b/i.test(t) ? [s.txs[i]!] : []));
      eq(readTxs.every((x) => x === snapshotTx), true, `${name}: every read is in the snapshot's transaction (${readTxs.join(",")})`);
    });
  }
});
