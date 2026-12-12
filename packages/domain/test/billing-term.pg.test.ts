/**
 * The billing run against a term date change, on a real PostgreSQL server. `terms.update` refuses date changes once a per-term fee is billed, but a run
 * that planned before the change would otherwise still insert an invoice item for the old first day. The insert transaction locks the term FOR SHARE
 * and drops a period that no longer starts when the term does.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/billing-term.pg.test.ts
 * The invariant checked after every race: a billed per-term item always carries the term's first day as it is now.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { sql } from "drizzle-orm"
import {
  createEnrollmentService,
  createFeeExceptionService,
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
    return { term, fee, enr: r.enrollment.id }
  }

  const day = (v: unknown) =>
    v instanceof Date ? v.toISOString().slice(0, 10) : String(v)
  const billedDays = async (enr: string) =>
    (
      await s.q(
        `SELECT period_start FROM invoice_item WHERE enrollment_id = $1 AND kind = 'recurring_fee' AND cancelled_at IS NULL`,
        [enr]
      )
    ).map((i) => day(i.period_start))
  const termStart = async (term: string) =>
    day(
      (
        await s.q(`SELECT starts_on FROM academic_term WHERE id = $1`, [term])
      )[0]!.starts_on
    )
  const refused = async (p: Promise<unknown>) => {
    try {
      await p
    } catch (e) {
      return (e as { code?: string }).code ?? "no code"
    }
    return null
  }

  test("the term edit commits between the plan and the insert: the edit stands, nothing is billed for the old first day, the next run bills the new one", async () => {
    const { term, enr } = await perTermEnrolment()
    let edit: string | null = "not run"
    const run = await createInvoicingService(s.db, {
      now: clock,
      afterPlan: async () => {
        edit = await refused(
          terms.update({ actor: s.root, termId: term, startsOn: "2027-03-02" })
        )
      },
    }).generateRecurringInvoices({ enrollmentIds: [enr] })
    expect(edit).toBeNull()
    expect(run.invoicesCreated.length).toBe(0)
    expect(await termStart(term)).toBe("2027-03-02")
    expect(await billedDays(enr)).toEqual([])
    await invoicing.generateRecurringInvoices({ enrollmentIds: [enr] })
    expect(await billedDays(enr)).toEqual(["2027-03-02"])
  })

  test("the billing run commits first: the term edit is refused as invalid_input and the first day stays", async () => {
    const { term, enr } = await perTermEnrolment()
    await invoicing.generateRecurringInvoices({ enrollmentIds: [enr] })
    expect(await billedDays(enr)).toEqual(["2027-03-01"])
    expect(
      await refused(
        terms.update({ actor: s.root, termId: term, startsOn: "2027-03-02" })
      )
    ).toBe("invalid_input")
    expect(await termStart(term)).toBe("2027-03-01")
  })

  test("a race between the two, whichever way it falls: a refused edit is invalid_input and changes nothing, an accepted edit is stored, and every billed item has the term's first day", async () => {
    for (let round = 0; round < 20; round++) {
      const { term, enr } = await perTermEnrolment()
      const startsOn = round % 2 === 0 ? "2027-03-02" : "2027-03-03"
      const [run, edit] = await Promise.allSettled([
        invoicing.generateRecurringInvoices({ enrollmentIds: [enr] }),
        terms.update({ actor: s.root, termId: term, startsOn }),
      ])
      expect(run.status).toBe("fulfilled")
      const start = await termStart(term)
      if (edit.status === "fulfilled") expect(start).toBe(startsOn)
      else {
        expect((edit.reason as { code?: string }).code).toBe("invalid_input")
        expect(start).toBe("2027-03-01")
      }
      for (const d of await billedDays(enr)) expect(d).toBe(start)
    }
  })

  test("a rate removal holding the fee option's lock: the term edit waits for it and is then refused for lack of a rate", async () => {
    const { term, fee } = await perTermEnrolment()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const held = new Promise<void>((r) => (locked = r))
    // What `endRate` does first: it takes the fee option's row lock, and it ends the rate before it commits.
    const removal = s.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM fee_structure WHERE id = ${fee} FOR UPDATE`
      )
      locked()
      await gate
      await tx.execute(
        sql`UPDATE fee_rate SET effective_to = '2027-03-01' WHERE fee_structure_id = ${fee}`
      )
    })
    let settled = false
    let edit: Promise<unknown> | undefined
    try {
      await Promise.race([held, removal])
      edit = refused(
        terms.update({ actor: s.root, termId: term, startsOn: "2027-03-02" })
      ).finally(() => (settled = true))
      await new Promise((r) => setTimeout(r, 400))
      expect(settled).toBe(false)
      release()
      await removal
      expect(await edit).toBe("invalid_input")
      expect(await termStart(term)).toBe("2027-03-01")
    } finally {
      // A failed assertion must not leave the held transaction open or the edit waiting on it.
      release()
      await Promise.allSettled([removal, edit])
    }
  })

  test("a fee exception waits for an invoice insert that holds the enrolment, so a billing run sees it or finishes first", async () => {
    const { enr } = await perTermEnrolment()
    await s.q(
      `UPDATE organization SET enabled_modules = jsonb_set(COALESCE(enabled_modules, '{}'::jsonb), '{fee_exceptions}', 'true')`
    )
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const held = new Promise<void>((r) => (locked = r))
    // What the insert transaction does: it share-locks the enrolment until it commits.
    const insert = s.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM enrollment WHERE id = ${enr} FOR SHARE`
      )
      locked()
      await gate
    })
    let settled = false
    let exception: Promise<unknown> | undefined
    try {
      await Promise.race([held, insert])
      exception = createFeeExceptionService(s.db, { now: clock })
        .createFeeException({
          enrollmentId: enr,
          kind: "discount",
          discountType: "percent",
          discountValue: "10",
          effectiveFrom: "2027-03-01",
          reason: "Late",
          createdBy: s.root,
        })
        .finally(() => (settled = true))
      await new Promise((r) => setTimeout(r, 400))
      expect(settled).toBe(false)
      release()
      await insert
      await exception
    } finally {
      // A failed assertion must not leave the held transaction open or the exception waiting on it.
      release()
      await Promise.allSettled([insert, exception])
    }
  })
})
