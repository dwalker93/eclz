/**
 * The billing run against a term date change, on a real PostgreSQL server. `terms.update` refuses date changes once a per-term fee is billed, but a run
 * that planned before the change would otherwise still insert an invoice item for the old first day. The insert transaction locks the term FOR SHARE
 * and drops a period that no longer starts when the term does.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/billing-term.pg.test.ts
 * The invariant checked after every race: a billed per-term item always carries the term's first day as it is now.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import {
  createEnrollmentService,
  createInvoicingService,
  createTermService,
} from "../src"
import { createPgScenario, pgUrl } from "./pg-fixture"

type Scenario = Awaited<ReturnType<typeof createPgScenario>>
const clock = () => new Date("2027-03-10T10:00:00Z")

describe.skipIf(!pgUrl)("billing run vs term dates (real PostgreSQL)", () => {
  let s: Scenario
  let invoicing: ReturnType<typeof createInvoicingService>
  let enrol: ReturnType<typeof createEnrollmentService>
  let terms: ReturnType<typeof createTermService>
  let grade = ""
  let subject = ""
  let branch = ""
  let n = 0

  beforeAll(async () => {
    s = await createPgScenario("billing")
    await s.q(`UPDATE organization SET timezone = 'UTC'`)
    invoicing = createInvoicingService(s.db, { now: clock })
    enrol = createEnrollmentService(s.db, { now: clock })
    terms = createTermService(s.db, { now: clock })
    grade = String(
      (
        await s.q(
          `SELECT id FROM grade_level ORDER BY ordinal OFFSET 5 LIMIT 1`
        )
      )[0]!.id
    )
    branch = String((await s.q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
    subject = await s.id(`INSERT INTO subject (name) VALUES ('Science')`)
  })
  afterAll(async () => {
    await s?.close()
  })

  const perTermEnrolment = async () => {
    const term = await s.id(
      `INSERT INTO academic_term (name, starts_on, ends_on) VALUES ($1, '2027-03-01', '2027-06-30')`,
      [`Term ${++n}`]
    )
    const c = await s.id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, term_id, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled','active',$4,true)`,
      [subject, branch, `Course ${++n}`, term]
    )
    const fee = await s.id(
      `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1,$2,$3,true,'recurring','per_term')`,
      [branch, c, `Fee ${++n}`]
    )
    await s.q(
      `INSERT INTO fee_rate (fee_structure_id, grade_level_id, amount, effective_from) VALUES ($1,$2,5000,'2020-01-01')`,
      [fee, grade]
    )
    const st = await s.id(
      `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`,
      [`B${++n}`, `Student ${n}`]
    )
    await s.q(
      `INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,'2020-01-01')`,
      [st, grade]
    )
    const r = await enrol.enrollStudent({ studentId: st, courseId: c })
    return { term, enr: r.enrollment.id }
  }

  test("whichever of the two commits first, a billed per-term item carries the term's first day", async () => {
    let changed = 0
    let billed = 0
    for (let round = 0; round < 40; round++) {
      const { term, enr } = await perTermEnrolment()
      const startsOn = round % 2 === 0 ? "2027-03-02" : "2027-03-03"
      const [run, edit] = await Promise.allSettled([
        invoicing.generateRecurringInvoices({ enrollmentIds: [enr] }),
        terms.update({ actor: s.root, termId: term, startsOn }),
      ])
      expect(run.status).toBe("fulfilled")
      const items = await s.q(
        `SELECT period_start FROM invoice_item WHERE enrollment_id = $1 AND kind = 'recurring_fee' AND cancelled_at IS NULL`,
        [enr]
      )
      const [t] = await s.q(
        `SELECT starts_on FROM academic_term WHERE id = $1`,
        [term]
      )
      const day = (v: unknown) =>
        v instanceof Date ? v.toISOString().slice(0, 10) : String(v)
      if (edit.status === "fulfilled") changed++
      for (const i of items) {
        billed++
        expect(day(i.period_start)).toBe(day(t!.starts_on))
      }
    }
    // Both sides did real work across the rounds, so the invariant above was exercised.
    expect(changed).toBeGreaterThan(0)
    expect(billed).toBeGreaterThan(0)
  })
})
