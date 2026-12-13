/**
 * Migration 0003 (unchanged since it was merged) labels issued recurring items by the shape of their period, taking ANY term with the same dates. Migration 0004
 * corrects what that got wrong: it clears only a 'per_term' label it can show is a leftover of that backfill, fills only the unambiguous empty rows, and keeps
 * everything else. Both are read from their files, so this runs the SQL that ships, as a database that ran 0003 first would run 0004.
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
const backfill0003 = statementFrom("drizzle/0003_invoice_item_billing_cycle.sql")
const MIGRATION_0004 = "drizzle/0004_invoice_item_billing_cycle_repair.sql"
const sql0004 = readFileSync(resolve(dbDir, MIGRATION_0004), "utf8")
/** The review query shipped as a comment block at the end of 0004. */
const reviewQuery = sql0004
  .slice(sql0004.indexOf("-- review-query-begin") + "-- review-query-begin".length, sql0004.indexOf("-- review-query-end"))
  .split("\n")
  .map((l) => l.replace(/^-- ?/, ""))
  .join("\n")
  .trim()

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
/** Before 0003 existed (its journal time is 2026-12-09): such an item can only have got its cycle from the backfill. */
const LEGACY = "2026-06-01T00:00:00Z"
/** After: the cycle on such an item may have been recorded when it was issued. */
const RECENT = "2027-01-15T00:00:00Z"
/** One issued recurring item for a fresh student enrolled in `courseId` on `feeId`, with the cycle label it carries and when it was created. */
const item = async (courseId: string, feeId: string, period: [string, string], cycle: string | null, createdAt = LEGACY, cancelled = false) => {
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
    `INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, period_start, period_end, billing_cycle, created_at, cancelled_at) VALUES ($1,'recurring_fee',1000,$2,$3,$4,$5,$6,$7,$8)`,
    [inv, enr, feeId, period[0], period[1], cycle, createdAt, cancelled ? createdAt : null]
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
const feeNPerTerm = await fee(cN, "per_term", false)
const t2 = await term("2027-08-01", "2027-08-31") // a one-month term: its period is also a calendar month
const cOne = await course(t2)
const feeOnePerTerm = await fee(cOne, "per_term")
const feeOneMonthly = await fee(cOne, "monthly", false)
const TERM = ["2027-03-01", "2027-07-01"] as [string, string]
const MONTH = ["2027-03-01", "2027-04-01"] as [string, string]
const ONE = ["2027-08-01", "2027-09-01"] as [string, string]
const NEITHER = ["2027-03-05", "2027-04-05"] as [string, string]

// The database as it stands after the ORIGINAL 0003: items that existed then have no cycle and are labelled by the backfill, which takes any term at all.
const legacy = {
  wholeMonth: await item(cT, feeTerm, MONTH, null),
  wholeTerm: await item(cT, feeMonthlyOnT, TERM, null), // option is monthly now, the period was the term
  monthOnlyPerTerm: await item(cN, feeNPerTerm, ONE, null), // a calendar month; ANOTHER course's one-month term has the same dates, so the backfill said per_term
  otherCoursesTerm: await item(cN, feeN, TERM, null), // dates of t1, but cN has no term: the backfill said per_term for a period that is no term of its own
  cancelledMonthOnly: await item(cN, feeNPerTerm, ONE, null, LEGACY, true), // the same mistake on a cancelled item
  oneMonthTermPer: await item(cOne, feeOnePerTerm, ONE, null), // fits both, its own term: labelled from the option
  oneMonthTermMonthly: await item(cOne, feeOneMonthly, ONE, null),
  neither: await item(cT, feeTerm, NEITHER, null),
}
await q(backfill0003)
// Items issued since, with the cycle recorded at issue.
const recent = {
  perTermOptionNowMonthly: await item(cT, feeMonthlyOnT, TERM, "per_term", RECENT), // a real per-term line
  monthly: await item(cT, feeTerm, MONTH, "monthly", RECENT),
  ambiguousMonthly: await item(cOne, feeOnePerTerm, ONE, "monthly", RECENT), // fits both; recorded as monthly
  contradictory: await item(cN, feeNPerTerm, ONE, "per_term", RECENT), // would be a mistake if it were legacy; here it could be either, so it is left for review
  cancelledRecent: await item(cN, feeNPerTerm, ONE, "per_term", RECENT, true),
  // Empty rows nobody labelled: one the period settles, one that fits both shapes.
  emptyMonth: await item(cT, feeTerm, ["2027-04-01", "2027-05-01"], null, RECENT),
  emptyTerm: await item(cT, feeTerm, TERM, null, RECENT),
  emptyAmbiguous: await item(cOne, feeOnePerTerm, ONE, null, RECENT),
  // An old item whose label the backfill could not have produced (a period that fits neither shape): it is not a leftover, so it is kept.
  oldOddLabel: await item(cT, feeTerm, NEITHER, "monthly"),
}

describe("what the original 0003 left behind", () => {
  test("it labelled by the period alone, taking another course's term, so some labels are wrong", async () => {
    eq(await cycleOf(legacy.wholeMonth), "monthly")
    eq(await cycleOf(legacy.wholeTerm), "per_term")
    eq(await cycleOf(legacy.monthOnlyPerTerm), "per_term") // wrong: a calendar month, and no term of its own
    eq(await cycleOf(legacy.otherCoursesTerm), "per_term") // wrong: no term of its own
    eq(await cycleOf(legacy.cancelledMonthOnly), "per_term")
    eq(await cycleOf(legacy.oneMonthTermPer), "per_term")
    eq(await cycleOf(legacy.oneMonthTermMonthly), "monthly")
    eq(await cycleOf(legacy.neither), null)
  })
})

describe("migration 0004, the whole file", () => {
  test("corrects what the backfill got wrong, and nothing else", async () => {
    await pg.exec(sql0004)
    // Right already, kept.
    eq(await cycleOf(legacy.wholeMonth), "monthly")
    eq(await cycleOf(legacy.wholeTerm), "per_term")
    // The month-only row the backfill called per_term is monthly, after the clear and the fill of the same run; a cancelled one is a backfill result like any other.
    eq(await cycleOf(legacy.monthOnlyPerTerm), "monthly")
    eq(await cycleOf(legacy.cancelledMonthOnly), "monthly")
    // A period that is no term of its own and not a month: cleared, and the period does not say, so it stays empty.
    eq(await cycleOf(legacy.otherCoursesTerm), null)
    // A one-month term fits both shapes: the label the backfill gave from the option is kept, not judged.
    eq(await cycleOf(legacy.oneMonthTermPer), "per_term")
    eq(await cycleOf(legacy.oneMonthTermMonthly), "monthly")
    eq(await cycleOf(legacy.neither), null)
    // Items that may carry a cycle recorded at issue are never cleared, even one that looks like the mistake and one that is cancelled.
    eq(await cycleOf(recent.perTermOptionNowMonthly), "per_term")
    eq(await cycleOf(recent.monthly), "monthly")
    eq(await cycleOf(recent.ambiguousMonthly), "monthly")
    eq(await cycleOf(recent.contradictory), "per_term")
    eq(await cycleOf(recent.cancelledRecent), "per_term")
    eq(await cycleOf(recent.oldOddLabel), "monthly")
    // Empty rows are filled only where the period settles it, never from the option's frequency.
    eq(await cycleOf(recent.emptyMonth), "monthly")
    eq(await cycleOf(recent.emptyTerm), "per_term")
    eq(await cycleOf(recent.emptyAmbiguous), null)
  })

  test("running it again changes nothing, including the month-only row", async () => {
    await pg.exec(sql0004)
    eq(await cycleOf(legacy.monthOnlyPerTerm), "monthly")
    eq(await cycleOf(legacy.cancelledMonthOnly), "monthly")
    eq(await cycleOf(legacy.otherCoursesTerm), null)
    eq(await cycleOf(legacy.oneMonthTermPer), "per_term")
    eq(await cycleOf(recent.contradictory), "per_term")
    eq(await cycleOf(recent.emptyAmbiguous), null)
    eq(await cycleOf(recent.emptyTerm), "per_term")
  })

  test("it is data only: it adds no column or constraint", () => {
    eq(/ALTER TABLE|CREATE |ADD COLUMN/i.test(sql0004.replace(/^--.*$/gm, "")), false)
  })

  test("the review query lists what is still unsettled: empty rows and the periods that fit both shapes, with every settled row left out", async () => {
    const rows = (await q(reviewQuery)) as { id: string }[]
    const listed = new Set(rows.map((r) => r.id))
    for (const unsettled of [legacy.otherCoursesTerm, legacy.neither, recent.emptyAmbiguous, legacy.oneMonthTermPer, legacy.oneMonthTermMonthly, recent.ambiguousMonthly])
      eq(listed.has(unsettled), true)
    for (const settled of [legacy.wholeMonth, legacy.wholeTerm, legacy.monthOnlyPerTerm, recent.monthly, recent.emptyMonth, recent.emptyTerm, recent.perTermOptionNowMonthly])
      eq(listed.has(settled), false)
  })
})
