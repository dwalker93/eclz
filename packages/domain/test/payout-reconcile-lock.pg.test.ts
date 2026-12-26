/**
 * Two payouts that reverse the commission of one voided payment take turns, on a real PostgreSQL server.
 *
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/payout-reconcile-lock.pg.test.ts
 * Without the lock on the payment's allocations, the second payout writes a reversal for an entry the first has just voided.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createCommissionService, createEnrollmentService, createPaymentService, createPayoutService, hmacSigner } from "../src"
import { createPgScenario, pgUrl } from "./pg-fixture"

type Scenario = Awaited<ReturnType<typeof createPgScenario>>

describe.skipIf(!pgUrl)("payout reconciliation (real PostgreSQL)", () => {
  let s: Scenario
  beforeAll(async () => {
    s = await createPgScenario("payout_lock")
  })
  afterAll(async () => {
    await s?.close()
  })

  test("two lecturers of one voided payment can be paid at the same moment", async () => {
    const now = () => new Date("2027-03-10T10:00:00Z")
    await s.q(`UPDATE organization SET timezone = 'UTC', enabled_modules = jsonb_set(COALESCE(enabled_modules,'{}'::jsonb), '{commissions}', 'true')`)
    const one = async (text: string) => String((await s.q(text))[0]!.id)
    const branch = await one(`SELECT id FROM branch LIMIT 1`)
    const grade = await one(`SELECT id FROM grade_level ORDER BY ordinal OFFSET 5 LIMIT 1`)
    const method = await one(`SELECT id FROM payment_method WHERE type = 'bank_transfer'`)
    const staff = await s.id(`INSERT INTO "user" (email) VALUES ('staff@example.com')`)
    const subject = await s.id(`INSERT INTO subject (name) VALUES ('Science')`)
    const slip = await s.id(`INSERT INTO file (storage_key, mime_type, size_bytes) VALUES ('slips/1.jpg', 'image/jpeg', 1000)`)
    const bank = await s.id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES ($1, 'BOC', 'T', '1')`, [branch])
    const course = await s.id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Shared','program','self_paced',false)`, [subject, branch])
    const lecturers: string[] = []
    for (const [i, name] of ["Ms A", "Mr B"].entries()) {
      const lecturer = await s.id(`INSERT INTO lecturer (full_name) VALUES ($1)`, [name])
      await s.q(`INSERT INTO commission_rule (lecturer_id, calc_type, commission_rate, effective_from) VALUES ($1,'percent',10,'2020-01-01')`, [lecturer])
      await s.q(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1,$2,$3,50)`, [course, lecturer, i === 0])
      lecturers.push(lecturer)
    }
    const fee = await s.id(`INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES ($1,$2,'Pkg',true,'one_time_package')`, [branch, course])
    await s.q(`INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1,10000,'2020-01-01')`, [fee])
    const student = await s.id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S-1','One Student','2014-05-01')`)
    await s.q(`INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,'2027-01-01')`, [student, grade])
    const enrolled = await createEnrollmentService(s.db, { now }).enrollStudent({ studentId: student, courseId: course })

    const paying = createPaymentService(s.db, { signer: hmacSigner("s"), now, hooks: createCommissionService({ now }).hooks })
    const paid = await paying.submitPayment({ studentId: student, branchId: branch, paymentMethodId: method, bankAccountId: bank, slipFileId: slip, amount: "10000", paidOn: "2027-03-10", referenceNo: "R1", submittedBy: staff, invoiceIds: [enrolled.invoiceId!] } as never)
    await paying.verifyPayment({ paymentId: paid.id, verifiedBy: staff })
    // A payment service without the commission hooks stands for the older writer after a rollback.
    await createPaymentService(s.db, { signer: hmacSigner("s"), now }).voidPayment({ paymentId: paid.id, voidedBy: staff, reason: "bounced" })

    // Voiding an entry is held open, so the second payout arrives while the first is still reversing.
    await s.q(`CREATE FUNCTION slow_void() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.5); RETURN NEW; END $$`)
    await s.q(`CREATE TRIGGER slow_void AFTER UPDATE ON commission_entry FOR EACH ROW WHEN (NEW.status = 'void') EXECUTE FUNCTION slow_void()`)
    const payouts = createPayoutService(s.db, { now })
    await Promise.all(lecturers.map((lecturerId) => payouts.createPayout({ lecturerId, periodEnd: "2027-03-11", createdBy: staff })))

    const rows = await s.q(`SELECT entry_type, status FROM commission_entry ORDER BY entry_type, status`)
    expect(rows.map((r) => `${r.entry_type}/${r.status}`)).toEqual(["accrual/void", "accrual/void"])
  })
})
