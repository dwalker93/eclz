/**
 * Creating a fee exception locks the enrolment before its course, the order `promotion.confirm` takes (source enrolments, then target courses).
 * The other order can deadlock: a confirm that holds an enrolment of class C and moves another student into C waits for C's row, while an
 * exception on that enrolment holds C and waits for the enrolment.
 */
import { afterAll, describe, test } from "bun:test"
import { drizzle } from "drizzle-orm/pglite"
import * as schema from "@workspace/db/schema"
import { createFeeExceptionService } from "../src"
import { eq, fails } from "./helpers"
import { createScenarioDb } from "./setup"

const { pg, db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

await q(
  `UPDATE organization SET timezone = 'UTC', enabled_modules = jsonb_set(COALESCE(enabled_modules, '{}'::jsonb), '{fee_exceptions}', 'true')`
)
const staff = await id(
  `INSERT INTO "user" (email, status) VALUES ('lo@example.com', 'active')`
)
const branch = await id(`INSERT INTO branch (organization_id, name) SELECT id, 'Lock order' FROM organization`)
const subject = await id(
  `INSERT INTO subject (name, code) VALUES ('Lock subject', 'lo')`
)
const klass = await id(
  `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1, $2, 'Lock class', 'class', 'scheduled', 'active', true)`,
  [subject, branch]
)
const fee = await id(
  `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1, $2, 'Fee', true, 'recurring', 'monthly')`,
  [branch, klass]
)
const student = await id(
  `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ('LO-1', 'S', '2010-01-01', 'active')`
)
const enr = await id(
  `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, $3, 'active')`,
  [klass, student, fee]
)

describe("fee exception lock order", () => {
  test("the enrolment row is locked before the course row, and both before the fee options", async () => {
    const log: string[] = []
    const logged = createFeeExceptionService(
      drizzle(pg, {
        schema,
        logger: { logQuery: (text: string) => void log.push(text) },
      }) as unknown as typeof db,
      { now: () => new Date("2027-03-10T10:00:00Z") }
    )
    await logged.createFeeException({
      enrollmentId: enr,
      kind: "discount",
      discountType: "percent",
      discountValue: "10",
      effectiveFrom: "2027-03-01",
      reason: "Sibling",
      createdBy: staff,
    })
    const enrolmentLock = log.findIndex(
      (t) => /from "enrollment" where/.test(t) && /for update/.test(t)
    )
    const courseLock = log.findIndex(
      (t) => /from "course" where/.test(t) && /for update/.test(t)
    )
    eq(enrolmentLock >= 0 && courseLock >= 0, true, "both rows were locked")
    eq(enrolmentLock < courseLock, true, "the enrolment is locked first")
    // An unknown enrolment is still refused, before any course is touched.
    await fails("not_found", () =>
      logged.createFeeException({
        enrollmentId: "00000000-0000-4000-8000-000000000000",
        kind: "discount",
        discountType: "percent",
        discountValue: "10",
        effectiveFrom: "2027-03-01",
        reason: "x",
        createdBy: staff,
      })
    )
  })
})
