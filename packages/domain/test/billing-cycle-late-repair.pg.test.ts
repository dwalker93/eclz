/**
 * The one-off script for a database that applied migration 0003 late (`packages/db/scripts/repair-0004-late-0003.sql`), run with the real psql against a real
 * server, because it uses psql's own commands (`\set`, `\if`, `:cutoff`). It clears the backfill's leftovers between 0003's journal time and the operator's
 * cutoff, fills only what the period settles, and ends in ROLLBACK until the operator changes it to COMMIT.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/billing-cycle-late-repair.pg.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createPgScenario, pgUrl } from "./pg-fixture"

type Scenario = Awaited<ReturnType<typeof createPgScenario>>
const scriptPath = resolve(import.meta.dir, "../../db/scripts/repair-0004-late-0003.sql")
const script = readFileSync(scriptPath, "utf8")
const CUTOFF = "2026-12-12 00:00:00+00"

describe.skipIf(!pgUrl)("the one-off repair for a late 0003 (real PostgreSQL, real psql)", () => {
  let s: Scenario
  let url = ""
  let dir = ""
  let commitScript = ""
  const ids: Record<string, string> = {}

  const run = (file: string, cutoff: string | null) => {
    const args = ["-X", "-q", url, ...(cutoff ? ["-v", `cutoff='${cutoff}'`] : []), "-f", file]
    const r = spawnSync("psql", args, { encoding: "utf8" })
    return { status: r.status, out: String(r.stdout) + String(r.stderr) }
  }
  const cycle = async (name: string) =>
    (await s.q(`SELECT billing_cycle AS c FROM invoice_item WHERE id = $1`, [ids[name]!]))[0]!.c as string | null

  beforeAll(async () => {
    s = await createPgScenario("latefix")
    const name = String((await s.q(`SELECT current_database() AS d`))[0]!.d)
    const target = new URL(pgUrl!)
    target.pathname = `/${name}`
    url = target.toString()
    dir = mkdtempSync(join(tmpdir(), "late-repair-"))
    commitScript = join(dir, "commit.sql")
    // What the operator does after reading the listing: change the last ROLLBACK to COMMIT.
    expect(script.trimEnd().endsWith("ROLLBACK;")).toBe(true)
    writeFileSync(commitScript, script.trimEnd().replace(/ROLLBACK;$/, "COMMIT;"))

    const branch = String((await s.q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
    const subject = await s.id(`INSERT INTO subject (name) VALUES ('Science')`)
    let n = 0
    const term = (a: string, b: string) => s.id(`INSERT INTO academic_term (name, starts_on, ends_on) VALUES ($1,$2,$3)`, [`T${++n}`, a, b])
    const course = (termId: string | null) =>
      termId
        ? s.id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, term_id, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled','active',$4,true)`, [subject, branch, `C${++n}`, termId])
        : s.id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1,$2,$3,'program','self_paced','active',false)`, [subject, branch, `C${++n}`])
    const fee = (courseId: string, frequency: string) =>
      s.id(`INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1,$2,$3,true,'recurring',$4)`, [branch, courseId, `F${++n}`, frequency])
    const t1 = await term("2027-03-01", "2027-06-30")
    const cT = await course(t1)
    const fT = await fee(cT, "per_term")
    const t2 = await term("2027-08-01", "2027-08-31") // another course's one-month term
    const cOne = await course(t2) // the course that owns the one-month term
    const fOne = await fee(cOne, "per_term")
    const cN = await course(null)
    const fN = await fee(cN, "per_term")
    const TERM: [string, string] = ["2027-03-01", "2027-07-01"]
    const MONTH: [string, string] = ["2027-03-01", "2027-04-01"]
    const ONE: [string, string] = ["2027-08-01", "2027-09-01"]
    const item = async (courseId: string, feeId: string, period: [string, string], label: string | null, createdAt: string, cancelled = false) => {
      const st = await s.id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [`L${++n}`, `Student ${n}`])
      const enr = await s.id(`INSERT INTO enrollment (course_id, student_id, fee_structure_id) VALUES ($1,$2,$3)`, [courseId, st, feeId])
      const inv = await s.id(`INSERT INTO invoice (student_id, branch_id, due_date, subtotal, total) VALUES ($1,$2,CURRENT_DATE + 7,1000,1000)`, [st, branch])
      return s.id(
        `INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, period_start, period_end, billing_cycle, created_at, cancelled_at) VALUES ($1,'recurring_fee',1000,$2,$3,$4,$5,$6,$7,$8)`,
        [inv, enr, feeId, period[0], period[1], label, createdAt, cancelled ? createdAt : null]
      )
    }
    const BEFORE_JOURNAL = "2026-12-01T00:00:00Z" // before 0003's journal time: 0004's business, not this script's
    const WINDOW = "2026-12-10T00:00:00Z" // after 0003's journal time, before the cutoff
    const AFTER = "2026-12-13T00:00:00Z" // after the cutoff: recorded at issue by the new app
    ids.windowMonthOnly = await item(cN, fN, ONE, "per_term", WINDOW) // a calendar month; another course's term has the same dates
    ids.windowOtherCourseTerm = await item(cN, fN, TERM, "per_term", WINDOW) // dates of a term that is not its own course's
    ids.windowCancelled = await item(cN, fN, ONE, "per_term", WINDOW, true)
    ids.windowOwnTerm = await item(cT, fT, TERM, "per_term", WINDOW) // legitimate: its own course's term
    ids.windowMonthly = await item(cT, fT, MONTH, "monthly", WINDOW)
    ids.windowOneMonthTerm = await item(cOne, fOne, ONE, "per_term", WINDOW) // its own one-month term: fits both shapes, so the label is not judged
    ids.windowOddMonthly = await item(cT, fT, ["2027-03-05", "2027-04-05"], "monthly", WINDOW) // a monthly label is never a leftover of the per_term mistake
    ids.windowEmptyMonth = await item(cT, fT, ["2027-04-01", "2027-05-01"], null, WINDOW)
    ids.windowEmptyAmbiguous = await item(cT, fT, ["2027-03-05", "2027-04-05"], null, WINDOW)
    ids.afterLooksBad = await item(cN, fN, ONE, "per_term", AFTER)
    ids.afterEmpty = await item(cT, fT, ["2027-04-01", "2027-05-01"], null, AFTER)
    ids.beforeLooksBad = await item(cN, fN, ONE, "per_term", BEFORE_JOURNAL)
    ids.beforeEmptyMonth = await item(cT, fT, ["2027-04-01", "2027-05-01"], null, BEFORE_JOURNAL) // before the journal time and empty: 0004's business, so the fill step must leave it
  })
  afterAll(async () => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    await s?.close()
  })

  test("without a cutoff it says so and changes nothing", async () => {
    const r = run(scriptPath, null)
    expect(r.out).toContain("Set the cutoff first")
    expect(await cycle("windowMonthOnly")).toBe("per_term")
  })

  test("as shipped it lists what it would clear and rolls everything back", async () => {
    const r = run(scriptPath, CUTOFF)
    expect(r.status).toBe(0)
    for (const listed of ["windowMonthOnly", "windowOtherCourseTerm", "windowCancelled"]) expect(r.out).toContain(ids[listed]!)
    for (const kept of ["windowOwnTerm", "windowMonthly", "afterLooksBad", "beforeLooksBad"]) expect(r.out).not.toContain(ids[kept]!)
    expect(await cycle("windowMonthOnly")).toBe("per_term")
    expect(await cycle("windowOtherCourseTerm")).toBe("per_term")
    expect(await cycle("windowEmptyMonth")).toBeNull()
  })

  test("with COMMIT it clears the window's leftovers, fills what the period settles, and touches nothing else", async () => {
    const r = run(commitScript, CUTOFF)
    expect(r.status).toBe(0)
    expect(await cycle("windowMonthOnly")).toBe("monthly") // cleared, then filled: a calendar month that is no term of its own
    expect(await cycle("windowCancelled")).toBe("monthly")
    expect(await cycle("windowOtherCourseTerm")).toBeNull() // cleared; the period does not say
    expect(await cycle("windowOwnTerm")).toBe("per_term") // its own course's term: kept
    expect(await cycle("windowMonthly")).toBe("monthly")
    expect(await cycle("windowOneMonthTerm")).toBe("per_term") // its own term, though also a calendar month: kept, not cleared
    expect(await cycle("windowOddMonthly")).toBe("monthly") // only per_term labels are cleared
    expect(await cycle("windowEmptyMonth")).toBe("monthly") // filled
    expect(await cycle("windowEmptyAmbiguous")).toBeNull() // neither shape: stays empty
    expect(await cycle("afterLooksBad")).toBe("per_term") // after the cutoff: recorded at issue
    expect(await cycle("afterEmpty")).toBeNull() // after the cutoff: not this script's
    expect(await cycle("beforeLooksBad")).toBe("per_term") // before 0003's journal time: migration 0004's business
    expect(await cycle("beforeEmptyMonth")).toBeNull() // likewise for an empty one: the fill step has the same lower bound
  })

  test("running it again changes nothing", async () => {
    const before = JSON.stringify(await s.q(`SELECT id, billing_cycle FROM invoice_item ORDER BY id`))
    expect(run(commitScript, CUTOFF).status).toBe(0)
    expect(JSON.stringify(await s.q(`SELECT id, billing_cycle FROM invoice_item ORDER BY id`))).toBe(before)
  })

  test("a later cutoff reaches rows created in between, and an earlier one does not", async () => {
    // afterLooksBad was created 2026-12-13: a cutoff of 12-12 left it, a cutoff of 12-14 clears it.
    expect(run(commitScript, "2026-12-11 00:00:00+00").status).toBe(0)
    expect(await cycle("afterLooksBad")).toBe("per_term")
    expect(run(commitScript, "2026-12-14 00:00:00+00").status).toBe(0)
    expect(await cycle("afterLooksBad")).toBe("monthly")
    expect(await cycle("afterEmpty")).toBe("monthly")
    expect(await cycle("beforeLooksBad")).toBe("per_term")
    expect(await cycle("beforeEmptyMonth")).toBeNull()
  })
})
