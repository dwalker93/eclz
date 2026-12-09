/**
 * The billing run plans in one transaction and inserts in another. Whatever a period was planned from (the term's first and last day, the billing
 * cycle of the fee option, the rate on the period's first day) is checked again at the insert, and a period whose basis changed is left for the next run,
 * with its discount. The `afterPlan` seam lands the rival write exactly between the two.
 */
import { afterAll, describe, test } from "bun:test"
import {
  createEnrollmentService,
  createInvoicingService,
  createFeeStructureService,
  createTermService,
} from "../src"
import { createAccessControlService } from "../src"
import { eq, fails } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})
const clock = () => new Date("2027-03-10T10:00:00Z")
await q(`UPDATE organization SET timezone = 'UTC'`)
const root = await id(
  `INSERT INTO "user" (email, status) VALUES ('root@example.com', 'active')`
)
await createAccessControlService(db).assignRole({
  userId: root,
  roleName: "root_admin",
  actor: root,
})
const terms = createTermService(db, { now: clock })
const fees = createFeeStructureService(db, { now: clock })
const enrol = createEnrollmentService(db, { now: clock })
const grade = String(
  (await q(`SELECT id FROM grade_level ORDER BY ordinal OFFSET 5 LIMIT 1`))[0]!
    .id
)
const branch = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
const subject = await id(`INSERT INTO subject (name) VALUES ('Science')`)
let n = 0

const setup = async (
  frequency: "per_term" | "monthly",
  withDiscount = false
) => {
  const term = await id(
    `INSERT INTO academic_term (name, starts_on, ends_on) VALUES ($1, '2027-03-01', '2027-06-30')`,
    [`Term ${++n}`]
  )
  const c = await id(
    `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, term_id, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled','active',$4,true)`,
    [subject, branch, `Course ${++n}`, term]
  )
  const fee = await id(
    `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1,$2,$3,true,'recurring',$4)`,
    [branch, c, `Fee ${++n}`, frequency]
  )
  await q(
    `INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1, 5000, '2020-01-01')`,
    [fee]
  )
  const st = await id(
    `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`,
    [`I${++n}`, `Student ${n}`]
  )
  await q(
    `INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,'2020-01-01')`,
    [st, grade]
  )
  const e = await enrol.enrollStudent({ studentId: st, courseId: c })
  return { term, fee, enr: e.enrollment.id, st, c }
}
const billedItems = async (enr: string) =>
  (await q(
    `SELECT amount, period_start::text AS p, period_end::text AS e FROM invoice_item WHERE enrollment_id = $1 AND kind = 'recurring_fee' AND cancelled_at IS NULL`,
    [enr]
  )) as { amount: string; p: string; e: string }[]
const runWith = (rival: () => Promise<unknown>, enr: string) =>
  createInvoicingService(db, {
    now: clock,
    afterPlan: async () => void (await rival()),
  }).generateRecurringInvoices({
    enrollmentIds: [enr],
  })
const plain = (enr: string) =>
  createInvoicingService(db, { now: clock }).generateRecurringInvoices({
    enrollmentIds: [enr],
  })

describe("a period planned from rows that change before the insert", () => {
  test("the term's last day moves: the per-term period is not billed with the old end, and the next run bills the new one", async () => {
    const s = await setup("per_term")
    const r = await runWith(
      () => terms.update({ actor: root, termId: s.term, endsOn: "2027-07-15" }),
      s.enr
    )
    eq(r.invoicesCreated.length, 0)
    eq((await billedItems(s.enr)).length, 0)
    const again = await plain(s.enr)
    eq(again.invoicesCreated.length, 1)
    eq(
      (await billedItems(s.enr)).map((i) => [i.p, i.e]),
      [["2027-03-01", "2027-07-16"]]
    )
  })

  test("the term's first day moves: not billed with the old start", async () => {
    const s = await setup("per_term")
    const r = await runWith(
      () =>
        terms.update({ actor: root, termId: s.term, startsOn: "2027-03-02" }),
      s.enr
    )
    eq(r.invoicesCreated.length, 0)
    eq((await billedItems(s.enr)).length, 0)
  })

  test("the fee option's cycle changes from per-term to monthly: the per-term draft is dropped", async () => {
    const s = await setup("per_term")
    await q(`UPDATE enrollment SET status = status WHERE id = $1`, [s.enr])
    const r = await runWith(async () => {
      await q(`UPDATE fee_structure SET frequency = 'monthly' WHERE id = $1`, [
        s.fee,
      ])
    }, s.enr)
    eq(r.invoicesCreated.length, 0)
    eq((await billedItems(s.enr)).length, 0)
  })

  test("a monthly draft is not held back by anything about the term", async () => {
    const s = await setup("monthly")
    const r = await runWith(
      () => terms.update({ actor: root, termId: s.term, endsOn: "2027-07-15" }),
      s.enr
    )
    eq(r.invoicesCreated.length, 1)
    eq((await billedItems(s.enr)).length >= 1, true)
  })

  test("the rate for the period's first day changes: the stale price is not billed", async () => {
    const s = await setup("per_term")
    const r = await runWith(async () => {
      await q(`UPDATE fee_rate SET amount = 6000 WHERE fee_structure_id = $1`, [
        s.fee,
      ])
    }, s.enr)
    eq(r.invoicesCreated.length, 0)
    const again = await plain(s.enr)
    eq(again.invoicesCreated.length, 1)
    eq(
      (await billedItems(s.enr)).map((i) => i.amount),
      ["6000.00"]
    )
  })

  test("nothing changes: it is billed as planned", async () => {
    const s = await setup("per_term")
    const r = await runWith(async () => {}, s.enr)
    eq(r.invoicesCreated.length, 1)
    eq(
      (await billedItems(s.enr)).map((i) => [i.amount, i.p, i.e]),
      [["5000.00", "2027-03-01", "2027-07-01"]]
    )
  })

  test("the billing cycle is recorded when issued, and a later change of the fee option does not unlock the term", async () => {
    const s = await setup("per_term")
    const r = await plain(s.enr)
    eq(r.invoicesCreated.length, 1)
    eq(
      (
        await q(
          `SELECT billing_cycle FROM invoice_item WHERE enrollment_id = $1 AND kind = 'recurring_fee'`,
          [s.enr]
        )
      ).map((x) => x.billing_cycle),
      ["per_term"]
    )
    // The enrolment ends and the option is later changed to monthly; the charge already issued is still a per-term charge.
    await q(`UPDATE enrollment SET status = 'dropped' WHERE id = $1`, [s.enr])
    await q(`UPDATE fee_structure SET frequency = 'monthly' WHERE id = $1`, [
      s.fee,
    ])
    await fails("invalid_input", () =>
      terms.update({ actor: root, termId: s.term, startsOn: "2027-03-02" })
    )
    eq(
      (await terms.list({ actor: root })).find((t) => t.id === s.term)!
        .datesLocked,
      true
    )
  })
})
