/**
 * The organization's time zone and the first invoice. The billing run plans in one transaction and inserts in another, with every date worked out in the
 * zone it read. If a settings save moves the zone in between (allowed only while no invoice item exists), the run reads the zone again under a lock at the
 * insert and plans again, so the invoice is dated in the zone that stands, never half in each. Once an invoice item exists the zone is locked.
 * The `afterPlan` seam lands the save exactly between the two.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import {
  createAccessControlService,
  createEnrollmentService,
  createInvoicingService,
  createOrganizationService,
} from "../src"
import { eq, fails } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})
// 20:00 UTC on 10 March is 01:30 on 11 March in Colombo.
const clock = () => new Date("2027-03-10T20:00:00Z")
await q(`UPDATE organization SET timezone = 'Asia/Colombo'`)
const root = await id(`INSERT INTO "user" (email, status) VALUES ('root@example.com', 'active')`)
await createAccessControlService(db).assignRole({ userId: root, roleName: "root_admin", actor: root })
const org = createOrganizationService(db)
const enrol = createEnrollmentService(db, { now: clock })
const grade = String((await q(`SELECT id FROM grade_level ORDER BY ordinal OFFSET 5 LIMIT 1`))[0]!.id)
const branch = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
const subject = await id(`INSERT INTO subject (name) VALUES ('Science')`)
let n = 0

const monthlyEnrolment = async () => {
  const c = await id(
    `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled','active',true)`,
    [subject, branch, `Course ${++n}`]
  )
  const fee = await id(
    `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1,$2,$3,true,'recurring','monthly')`,
    [branch, c, `Fee ${++n}`]
  )
  await q(`INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1, 5000, '2020-01-01')`, [fee])
  const st = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [`Z${++n}`, `Student ${n}`])
  await q(`INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,'2020-01-01')`, [st, grade])
  return (await enrol.enrollStudent({ studentId: st, courseId: c })).enrollment.id
}
const zone = async () => String((await q(`SELECT timezone FROM organization`))[0]!.timezone)
const issued = async (enr: string) =>
  (await q(
    `SELECT DISTINCT i.issued_on::text AS d FROM invoice i JOIN invoice_item t ON t.invoice_id = i.id WHERE t.enrollment_id = $1`,
    [enr]
  )).map((r) => String(r.d))

const move = async (to: string) => {
  const from = await zone()
  await org.update({ actor: root, changes: { timezone: to }, expected: { timezone: from } })
}
const billedCount = async () => Number((await q(`SELECT count(*)::int AS n FROM invoice_item`))[0]!.n)

describe("a time zone save between the plan and the insert", () => {
  test("a zone that keeps moving is not chased forever: the run is given up after two new plans and bills nothing", async () => {
    const enr = await monthlyEnrolment()
    let plans = 0
    let failure: unknown
    try {
      await createInvoicingService(db, {
        now: clock,
        afterPlan: async () => {
          plans++
          await move((await zone()) === "UTC" ? "Asia/Colombo" : "UTC")
        },
      }).generateRecurringInvoices({ enrollmentIds: [enr] })
    } catch (e) {
      failure = e
    }
    eq(plans, 3)
    eq(failure instanceof Error, true)
    eq(await billedCount(), 0)
    await move("Asia/Colombo")
  })

  test("the save lands between the plan and the insert: the plan is made again and the invoice is dated in the new zone, whole", async () => {
    const enr = await monthlyEnrolment()
    eq(await zone(), "Asia/Colombo")
    let plans = 0
    const r = await createInvoicingService(db, {
      now: clock,
      afterPlan: async () => {
        // only the first plan is interrupted
        if (plans++ === 0) await move("UTC")
      },
    }).generateRecurringInvoices({ enrollmentIds: [enr] })
    eq(plans, 2)
    eq(await zone(), "UTC")
    eq(r.asOf, "2027-03-10")
    eq(r.invoicesCreated.length, 1)
    eq(await issued(enr), ["2027-03-10"])
    // the first invoice item exists now: the zone is locked, and the refusal leaves it as it is
    await fails("timezone_locked", () =>
      org.update({ actor: root, changes: { timezone: "Asia/Colombo" }, expected: { timezone: "UTC" } })
    )
    eq(await zone(), "UTC")
  })

  test("with no save in between, the invoice is dated on the day of the zone that stands", async () => {
    const enr = await monthlyEnrolment()
    const r = await createInvoicingService(db, { now: clock }).generateRecurringInvoices({ enrollmentIds: [enr] })
    eq([r.asOf, r.invoicesCreated.length], ["2027-03-10", 1])
    eq(await issued(enr), ["2027-03-10"])
  })
})

describe("every transaction that writes an invoice reads the zone under the lock", () => {
  const src = (f: string) => readFileSync(resolve(import.meta.dir, "../src", f), "utf8")
  // The purchase of a content item, the enrolment that issues a package invoice, and the installment added when an invoice grows after it was fully paid.
  test("content purchase, enrolment and the extra installment date themselves with todayForBilling", () => {
    expect(src("content.ts").match(/todayForBilling\(tx, now\(\)\)/g)?.length).toBe(1)
    expect(src("enrollment.ts").match(/todayForBilling\(tx, now\(\)\)/g)?.length).toBe(1)
    expect(src("invoicing.ts").match(/todayForBilling\(tx, now\(\)\)/g)?.length).toBe(1)
    // the purchase reads the zone just before it inserts its invoice, the enrolment at the top of its transaction
    expect(src("content.ts")).toMatch(/todayForBilling\(tx, now\(\)\);\s+const channel/)
    expect(src("enrollment.ts")).toMatch(/async enrollStudent[\s\S]{0,400}?todayForBilling\(tx, now\(\)\)/)
    expect(src("invoicing.ts")).toMatch(/todayForBilling\(tx, now\(\)\)\s+const due/)
  })
  test("the recurring run plans in the zone it read and checks it under the lock before it inserts", () => {
    const code = src("invoicing.ts")
    expect(code).toMatch(/if \(\(await lockedTimezone\(tx\)\) !== zone\) throw new ZoneMoved\(\)/)
    expect(code).toMatch(/const today = localDate\(now\(\), zone\)/)
  })
})
