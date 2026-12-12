/**
 * Migration 0003 labels issued recurring items by the shape of their period, and its repair (the first statement of migration 0004) clears only the labels an earlier backfill got wrong.
 * Both statements are read from their files, so this runs the SQL that ships.
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterAll, describe, test } from "bun:test"
import { eq } from "./helpers"
import { createScenarioDb } from "./setup"

const { pg, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

const dbDir = resolve(import.meta.dir, "../../db")
const statementFrom = (file: string, from = 'UPDATE "invoice_item"') => {
  const sql = readFileSync(resolve(dbDir, file), "utf8")
  const rest = sql.slice(sql.indexOf(from))
  const end = rest.indexOf("--> statement-breakpoint")
  return (end < 0 ? rest : rest.slice(0, end)).trim().replace(/;\s*$/, "")
}
const backfill = statementFrom("drizzle/0003_invoice_item_billing_cycle.sql")
const MIGRATION_0004 = "drizzle/0004_invoice_item_billing_cycle_repair.sql"
const repair = statementFrom(MIGRATION_0004, 'UPDATE "invoice_item" ii SET "billing_cycle" = NULL')

const branch = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
const subject = await id(`INSERT INTO subject (name) VALUES ('Science')`)
let n = 0
const term = (from: string, to: string) =>
  id(`INSERT INTO academic_term (name, starts_on, ends_on) VALUES ($1, $2, $3)`, [`T${++n}`, from, to])
const course = (termId: string | null) =>
  termId
    ? id(
        `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, term_id, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled','active',$4,true)`,
        [subject, branch, `C${++n}`, termId]
      )
    : id(
        `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1,$2,$3,'program','self_paced','active',false)`,
        [subject, branch, `C${++n}`]
      )
const fee = (courseId: string, frequency: "monthly" | "per_term", isDefault = true) =>
  id(
    `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1,$2,$3,$4,'recurring',$5)`,
    [branch, courseId, `F${++n}`, isDefault, frequency]
  )
/** One issued recurring item for a fresh student enrolled in `courseId` on `feeId`, with the cycle label it carries now. */
const item = async (courseId: string, feeId: string, period: [string, string], cycle: string | null) => {
  const st = await id(
    `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`,
    [`B${++n}`, `Student ${n}`]
  )
  const enr = await id(`INSERT INTO enrollment (course_id, student_id, fee_structure_id) VALUES ($1,$2,$3)`, [courseId, st, feeId])
  const inv = await id(
    `INSERT INTO invoice (student_id, branch_id, due_date, subtotal, total) VALUES ($1,$2,CURRENT_DATE + 7,1000,1000)`,
    [st, branch]
  )
  return id(
    `INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, period_start, period_end, billing_cycle) VALUES ($1,'recurring_fee',1000,$2,$3,$4,$5,$6)`,
    [inv, enr, feeId, period[0], period[1], cycle]
  )
}
const cycleOf = async (itemId: string) =>
  (await q(`SELECT billing_cycle AS c FROM invoice_item WHERE id = $1`, [itemId]))[0]!.c as string | null

const t1 = await term("2027-03-01", "2027-06-30") // a four-month term
const cT = await course(t1)
const feeTerm = await fee(cT, "per_term")
const feeMonthlyOnT = await fee(cT, "monthly", false) // the option the term course was later switched to
const cN = await course(null) // a course with no term
const feeN = await fee(cN, "monthly")
const t2 = await term("2027-08-01", "2027-08-31") // a one-month term: its period is also a calendar month
const cOne = await course(t2)
const feeOnePerTerm = await fee(cOne, "per_term")
const feeOneMonthly = await fee(cOne, "monthly", false)
const TERM = ["2027-03-01", "2027-07-01"] as [string, string]
const MONTH = ["2027-03-01", "2027-04-01"] as [string, string]
const ONE = ["2027-08-01", "2027-09-01"] as [string, string]

describe("the backfill statement", () => {
  test("labels by the period's shape and takes the term from the item's own course", async () => {
    const wholeMonth = await item(cT, feeTerm, MONTH, null)
    const wholeTerm = await item(cT, feeMonthlyOnT, TERM, null) // option's frequency is monthly now, the period was a term
    const otherCoursesTerm = await item(cN, feeN, TERM, null) // dates of t1, but cN has no term: a term of ANOTHER course does not count
    const oneMonthTermPer = await item(cOne, feeOnePerTerm, ONE, null)
    const oneMonthTermMonthly = await item(cOne, feeOneMonthly, ONE, null)
    const neither = await item(cT, feeTerm, ["2027-03-05", "2027-04-05"], null)
    await q(backfill)
    eq(await cycleOf(wholeMonth), "monthly")
    eq(await cycleOf(wholeTerm), "per_term")
    eq(await cycleOf(otherCoursesTerm), null)
    eq(await cycleOf(oneMonthTermPer), "per_term") // fits both: the option's frequency decides
    eq(await cycleOf(oneMonthTermMonthly), "monthly")
    eq(await cycleOf(neither), null)
  })

  test("running it again never overwrites a cycle that is already recorded", async () => {
    const recorded = await item(cT, feeMonthlyOnT, TERM, "per_term") // issued as per-term, the option is monthly now
    // Issued as monthly on a one-month-term course whose option is per-term now: the shape fits both, so only the "empty rows only" rule keeps it monthly.
    const recordedAmbiguous = await item(cOne, feeOnePerTerm, ONE, "monthly")
    await q(backfill)
    eq(await cycleOf(recorded), "per_term")
    eq(await cycleOf(recordedAmbiguous), "monthly")
  })
})

describe("migration 0004 (repair, then backfill)", () => {
  test("clears the labels that contradict their period and leaves every other recorded cycle", async () => {
    const wrongTerm = await item(cT, feeMonthlyOnT, TERM, "monthly") // old backfill: option's frequency on a term period
    const wrongMonth = await item(cT, feeTerm, MONTH, "per_term") // old backfill: option's frequency on a calendar-month period
    const keptPerTerm = await item(cT, feeMonthlyOnT, TERM, "per_term") // recorded at issue; the option has since changed to monthly
    const keptMonthly = await item(cT, feeTerm, MONTH, "monthly")
    const ambiguous = await item(cOne, feeOnePerTerm, ONE, "per_term") // fits both shapes: not judged
    const unrelated = await item(cT, feeTerm, ["2027-03-05", "2027-04-05"], "monthly") // fits neither: not judged
    await q(repair)
    eq(await cycleOf(wrongTerm), null)
    eq(await cycleOf(wrongMonth), null)
    eq(await cycleOf(keptPerTerm), "per_term")
    eq(await cycleOf(keptMonthly), "monthly")
    eq(await cycleOf(ambiguous), "per_term")
    eq(await cycleOf(unrelated), "monthly")
    await q(backfill)
    eq(await cycleOf(wrongTerm), "per_term")
    eq(await cycleOf(wrongMonth), "monthly")
    eq(await cycleOf(keptPerTerm), "per_term")
  })
  test("the whole migration file, run as a database that recorded 0003 earlier would run it, gives the same result and is safe to repeat", async () => {
    const wrongTerm = await item(cT, feeMonthlyOnT, TERM, "monthly")
    const keptPerTerm = await item(cT, feeMonthlyOnT, TERM, "per_term")
    const ambiguous = await item(cOne, feeOnePerTerm, ONE, "per_term")
    const sql = readFileSync(resolve(dbDir, MIGRATION_0004), "utf8")
    await pg.exec(sql)
    eq(await cycleOf(wrongTerm), "per_term")
    eq(await cycleOf(keptPerTerm), "per_term")
    eq(await cycleOf(ambiguous), "per_term")
    await pg.exec(sql)
    eq(await cycleOf(wrongTerm), "per_term")
    eq(await cycleOf(keptPerTerm), "per_term")
    // Data only: it adds no column or constraint.
    eq(/ALTER TABLE|CREATE |ADD COLUMN/i.test(sql.replace(/^--.*$/gm, "")), false)
  })
})
