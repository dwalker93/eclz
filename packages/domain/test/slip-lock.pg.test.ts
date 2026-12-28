/**
 * The locks of a submitted payment (the slip lock 7032, and the shared lock on the bank account), on a real PostgreSQL server (PGlite has one connection and cannot race). Runs only when TEST_DATABASE_URL is set.
 *
 * Portal payments are serialised per student, so two children's payments carrying the same slip would both pass the "already sent" check.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createDb } from "@workspace/db/client";
import { seedDefaults } from "@workspace/db/seed";
import { createAccessControlService, createPaymentService, ServiceError, type Db } from "../src";

const url = process.env.TEST_DATABASE_URL;
const dir = resolve(import.meta.dir, "../../db/drizzle");
const tags = (JSON.parse(readFileSync(join(dir, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] }).entries.map((e) => e.tag);

describe.skipIf(!url)("one payment slip, sent twice at once (real PostgreSQL)", () => {
  const dbName = `eclz_sliplock_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  type Sql = ReturnType<typeof createDb>["client"];
  let admin: Sql;
  let sql: Sql;
  let db: Db;
  let root = "";

  beforeAll(async () => {
    admin = createDb(url!).client;
    await admin.unsafe(`CREATE DATABASE ${dbName}`);
    const target = new URL(url!);
    target.pathname = `/${dbName}`;
    const created = createDb(target.toString());
    sql = created.client;
    db = created.db as unknown as Db;
    for (const t of tags) await sql.unsafe(readFileSync(join(dir, `${t}.sql`), "utf8"));
    await seedDefaults(db, { organizationName: "Test Institute", type: "institution" });
    const [u] = await sql`INSERT INTO "user" (email, status) VALUES ('root@example.com', 'active') RETURNING id`;
    root = u!.id as string;
    await createAccessControlService(db).assignRole({ userId: root, roleName: "root_admin", actor: root });
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    await admin?.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end({ timeout: 5 });
  });

  test("only one of two students' payments with the same slip is taken", async () => {
    const payments = createPaymentService(db, { signer: { sign: () => "s", verify: () => true } as never });
    const [branch] = await sql`SELECT id FROM branch WHERE is_default`;
    const [method] = await sql`UPDATE payment_method SET is_active = true WHERE type = 'bank_transfer' RETURNING id`;
    const [account] = await sql`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES (${branch!.id}, 'Bank', 'Institute', '1') RETURNING id`;
    for (let round = 0; round < 8; round++) {
      const [slip] = await sql`INSERT INTO file (uploaded_by, storage_key, mime_type, size_bytes) VALUES (${root}, ${`slip-${round}`}, 'application/pdf', 1) RETURNING id`;
      const students: string[] = [];
      for (const n of [1, 2]) {
        const [s] = await sql`INSERT INTO student (student_no, full_name, date_of_birth) VALUES (${`SL-${round}-${n}`}, 'Child', '2010-01-01') RETURNING id`;
        await sql`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES (${s!.id}, ${branch!.id}, true)`;
        await sql`INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, discount_total, total, status) VALUES (${s!.id}, ${branch!.id}, '2027-01-01', '2027-02-01', 100, 0, 100, 'pending')`;
        students.push(s!.id as string);
      }
      const sent = await Promise.allSettled(
        students.map((studentId, i) =>
          payments.submitPayment({
            studentId,
            branchId: branch!.id as string,
            paymentMethodId: method!.id as string,
            bankAccountId: account!.id as string,
            amount: "50.00",
            referenceNo: `R-${round}-${i}`,
            slipFileId: slip!.id as string,
            submittedBy: root,
            limits: { maxPending: 3 },
          }),
        ),
      );
      expect(sent.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect((sent.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(ServiceError);
    }
  });

  test("a payment waits for a correction of the account that is under way, and is refused for the old details", async () => {
    const payments = createPaymentService(db, { signer: { sign: () => "s", verify: () => true } as never });
    const [branch] = await sql`SELECT id FROM branch WHERE is_default`;
    const [method] = await sql`UPDATE payment_method SET is_active = true WHERE type = 'bank_transfer' RETURNING id`;
    const [account] = await sql`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES (${branch!.id}, 'Bank', 'Institute', '900') RETURNING id`;
    const [slip] = await sql`INSERT INTO file (uploaded_by, storage_key, mime_type, size_bytes) VALUES (${root}, 'corrected', 'application/pdf', 1) RETURNING id`;
    const [student] = await sql`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('CORR-1', 'Child', '2010-01-01') RETURNING id`;
    await sql`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES (${student!.id}, ${branch!.id}, true)`;
    const send = () =>
      payments.submitPayment({
        studentId: student!.id as string,
        branchId: branch!.id as string,
        paymentMethodId: method!.id as string,
        bankAccountId: account!.id as string,
        amount: "50.00",
        referenceNo: "CORR",
        slipFileId: slip!.id as string,
        submittedBy: root,
        shownAccount: { bankName: "Bank", accountNumber: "900" },
      });
    let sent: Promise<unknown> | undefined;
    await sql.begin(async (edit) => {
      await edit`UPDATE bank_account SET account_number = '901' WHERE id = ${account!.id}`;
      sent = send().then(
        () => "taken",
        (e: unknown) => (e as ServiceError).code,
      );
      await Bun.sleep(300);
    });
    expect(await sent).toBe("bank_account_invalid");
  });
});
