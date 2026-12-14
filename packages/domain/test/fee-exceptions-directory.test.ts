/**
 * The fee exception directory: a row's contents, each filter, search, the total and paging, the branch scope, the status rule on the day's boundaries (and that the
 * filter, the cards and the pure function agree), the summary counts, and that reads work with the module off (D22).
 */
import { afterAll, describe, test } from "bun:test"
import { createFeeExceptionService, feeExceptionStatus } from "../src"
import { eq } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

await q(
  `UPDATE organization SET timezone = 'UTC', enabled_modules = jsonb_set(COALESCE(enabled_modules, '{}'::jsonb), '{fee_exceptions}', 'true')`
)
const TODAY = "2027-03-10"
const clock = { now: new Date(`${TODAY}T10:00:00Z`) }
const svc = createFeeExceptionService(db, { now: () => clock.now })

const staff = await id(
  `INSERT INTO "user" (email, name, status) VALUES ('fx-staff@example.com', 'Ada Staff', 'active')`
)
const ender = await id(
  `INSERT INTO "user" (email, name, status) VALUES ('fx-ender@example.com', '', 'active')`
)
const bA = await id(
  `INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Fx A')`
)
const bB = await id(
  `INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Fx B')`
)
const subject = await id(
  `INSERT INTO subject (name, code) VALUES ('Fx subject', 'fx')`
)
const mkCourse = (branchId: string, name: string) =>
  id(
    `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1, $2, $3, 'class', 'scheduled', 'active', true)`,
    [subject, branchId, name]
  )
const c1 = await mkCourse(bA, "Fx Maths")
const c2 = await mkCourse(bB, "Fx Science")
const mkFee = (branchId: string, courseId: string, name: string, isDefault: boolean) =>
  id(
    `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1, $2, $3, $4, 'recurring', 'monthly')`,
    [branchId, courseId, name, isDefault]
  )
const f1 = await mkFee(bA, c1, "Maths monthly", true)
const f1alt = await mkFee(bA, c1, "Maths termly", false)
const f2 = await mkFee(bB, c2, "Science monthly", true)
const f2alt = await mkFee(bB, c2, "Science termly", false)
const mkEnrol = async (no: string, name: string, courseId: string, feeId: string) => {
  const s = await id(
    `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, $2, '2012-01-01', 'active')`,
    [no, name]
  )
  return id(
    `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, $3, 'active')`,
    [courseId, s, feeId]
  )
}
const eA = await mkEnrol("FX-1", "Alice Perera", c1, f1)
const eB = await mkEnrol("FX-2", "Bimal Silva", c1, f1)
const eC = await mkEnrol("FX-3", "Chamari Fernando", c1, f1)
const eD = await mkEnrol("FX-4", "Dinesh Bandara", c2, f2)
const eE = await mkEnrol("FX-5", "Eshani Jayasinghe", c2, f2)

type Ex = {
  enrol: string
  course: string
  kind: "discount" | "alternate_option"
  alt?: string
  from: string
  to?: string
  endedBy?: string
  reason: string
}
const mkEx = (e: Ex) =>
  id(
    e.kind === "discount"
      ? `INSERT INTO fee_exception (enrollment_id, course_id, kind, discount_type, discount_value, effective_from, effective_to, reason, created_by, ended_by) VALUES ($1, $2, 'discount', 'percent', '10', $3, $4, $5, $6, $7)`
      : `INSERT INTO fee_exception (enrollment_id, course_id, kind, alternate_fee_structure_id, effective_from, effective_to, reason, created_by, ended_by) VALUES ($1, $2, 'alternate_option', '${e.alt}', $3, $4, $5, $6, $7)`,
    [e.enrol, e.course, e.from, e.to ?? null, e.reason, staff, e.endedBy ?? null]
  )
// One of each standing, with the day's boundaries: starts today, ends today (exclusive), ends tomorrow, starts tomorrow.
const x1 = await mkEx({ enrol: eA, course: c1, kind: "discount", from: "2027-03-01", reason: "Sibling discount" })
const x2 = await mkEx({ enrol: eB, course: c1, kind: "alternate_option", alt: f1alt, from: TODAY, reason: "Prepaid termly" })
const x3 = await mkEx({ enrol: eC, course: c1, kind: "discount", from: "2027-03-11", reason: "Starts tomorrow" })
const x4 = await mkEx({ enrol: eD, course: c2, kind: "discount", from: "2027-01-01", to: TODAY, endedBy: ender, reason: "Ended today" })
const x5 = await mkEx({ enrol: eE, course: c2, kind: "alternate_option", alt: f2alt, from: "2027-01-01", to: "2027-03-11", reason: "Ends tomorrow" })
// x4 and x5 start on the same day, so the list tells them apart by creation time. Rows made in one instant would fall back to the id and the order would vary from run to run: give each its own time.
for (const [n, x] of [x1, x2, x3, x4, x5].entries())
  await q(`UPDATE fee_exception SET created_at = TIMESTAMPTZ '2027-01-01 00:00:00+00' + ($2 || ' minutes')::interval WHERE id = $1`, [x, String(n)])

const ids = (r: { exceptions: { id: string }[] }) => r.exceptions.map((e) => e.id)
const sorted = (a: string[]) => [...a].sort()

describe("the fee exception directory", () => {
  test("a row carries the student, class, branch, kind, alternate fee name, who created and ended it, and its standing", async () => {
    const all = await svc.list({ scope: "all" })
    eq(all.total, 5)
    const r1 = all.exceptions.find((e) => e.id === x1)!
    eq(r1.studentName, "Alice Perera")
    eq(r1.studentNo, "FX-1")
    eq(r1.courseName, "Fx Maths")
    eq(r1.branchName, "Fx A")
    eq(r1.kind, "discount")
    eq(r1.discountType, "percent")
    eq(r1.discountValue, "10.00")
    eq(r1.alternateFeeName, null)
    eq(r1.createdByName, "Ada Staff")
    eq(r1.endedByName, null)
    eq(r1.reason, "Sibling discount")
    const r2 = all.exceptions.find((e) => e.id === x2)!
    eq(r2.alternateFeeName, "Maths termly")
    eq(r2.discountType, null)
    // An ender with no display name falls back to the email.
    eq(all.exceptions.find((e) => e.id === x4)!.endedByName, "fx-ender@example.com")
  })

  test("the standing on the day's boundaries: starts today is active, ends today is ended (the end is exclusive), ends tomorrow is active, starts tomorrow is scheduled", async () => {
    const all = await svc.list({ scope: "all" })
    const st = (x: string) => all.exceptions.find((e) => e.id === x)!.status
    eq(st(x1), "active")
    eq(st(x2), "active")
    eq(st(x3), "scheduled")
    eq(st(x4), "ended")
    eq(st(x5), "active")
  })

  test("the status filter, the cards and the pure function agree with each row's standing", async () => {
    const all = await svc.list({ scope: "all" })
    for (const status of ["active", "scheduled", "ended"] as const) {
      const filtered = await svc.list({ scope: "all", status })
      eq(sorted(ids(filtered)), sorted(all.exceptions.filter((e) => feeExceptionStatus(e, TODAY) === status).map((e) => e.id)), status)
      for (const e of filtered.exceptions) eq(feeExceptionStatus(e, TODAY), status)
    }
    const s = await svc.summary({ scope: "all" })
    eq(s.active, 3)
    eq(s.scheduled, 1)
    eq(s.ended, 1)
  })

  test("the standing follows the organization's day, not the server's", async () => {
    // 2027-03-10 20:00 UTC is already 11 March in Colombo: the exception starting on the 11th is then active.
    await q(`UPDATE organization SET timezone = 'Asia/Colombo'`)
    clock.now = new Date("2027-03-10T20:00:00Z")
    try {
      const all = await svc.list({ scope: "all" })
      eq(all.exceptions.find((e) => e.id === x3)!.status, "active")
      // Ending on the 11th is exclusive, so on the 11th it is already over.
      eq(all.exceptions.find((e) => e.id === x5)!.status, "ended")
      eq(all.exceptions.find((e) => e.id === x4)!.status, "ended")
      const s = await svc.summary({ scope: "all" })
      eq(s.scheduled, 0)
      eq(s.active, 3)
      eq(s.ended, 2)
    } finally {
      await q(`UPDATE organization SET timezone = 'UTC'`)
      clock.now = new Date(`${TODAY}T10:00:00Z`)
    }
  })

  test("filters: class, kind, and search by student name or number (case-insensitive, with wildcards taken literally)", async () => {
    eq(sorted(ids(await svc.list({ scope: "all", courseId: c1 }))), sorted([x1, x2, x3]))
    eq(sorted(ids(await svc.list({ scope: "all", courseId: c2 }))), sorted([x4, x5]))
    eq(sorted(ids(await svc.list({ scope: "all", kind: "alternate_option" }))), sorted([x2, x5]))
    eq(sorted(ids(await svc.list({ scope: "all", kind: "discount" }))), sorted([x1, x3, x4]))
    eq(ids(await svc.list({ scope: "all", search: "alice" })), [x1])
    eq(ids(await svc.list({ scope: "all", search: "FX-4" })), [x4])
    eq((await svc.list({ scope: "all", search: "%" })).total, 0)
    eq((await svc.list({ scope: "all", search: "_" })).total, 0)
    eq((await svc.list({ scope: "all", courseId: c1, kind: "alternate_option", status: "active" })).total, 1)
  })

  test("newest start first, then paging with the total of all matches", async () => {
    const p1 = await svc.list({ scope: "all", limit: 2, offset: 0 })
    const p2 = await svc.list({ scope: "all", limit: 2, offset: 2 })
    const p3 = await svc.list({ scope: "all", limit: 2, offset: 4 })
    eq(p1.total, 5)
    eq(p2.total, 5)
    eq([...ids(p1), ...ids(p2), ...ids(p3)], [x3, x2, x1, x5, x4])
    eq((await svc.list({ scope: "all", offset: 10 })).exceptions.length, 0)
  })

  test("branch scope: only the exceptions of classes in the caller's branches; a class outside the scope matches nothing; no branches shows nothing", async () => {
    const a = await svc.list({ scope: [bA] })
    eq(a.total, 3)
    eq(sorted(ids(a)), sorted([x1, x2, x3]))
    eq((await svc.list({ scope: [bA], courseId: c2 })).total, 0)
    eq((await svc.list({ scope: [bA, bB] })).total, 5)
    const none = await svc.list({ scope: [] })
    eq(none.total, 0)
    eq(none.exceptions.length, 0)
    const sa = await svc.summary({ scope: [bA] })
    eq(sa.total, 3)
    eq(sa.active, 2)
    eq(sa.scheduled, 1)
    eq(sa.ended, 0)
    eq((await svc.summary({ scope: [] })).total, 0)
  })

  test("the cards: totals by standing and by kind, not narrowed by anything but scope", async () => {
    const s = await svc.summary({ scope: "all" })
    eq(s.total, 5)
    eq(s.alternateOptions, 2)
    eq(s.discounts, 3)
    eq(s.enabled, true)
  })

  test("with the module off, exceptions stay readable and the cards say it is off (D22); creating is still refused", async () => {
    await q(`UPDATE organization SET enabled_modules = jsonb_set(enabled_modules, '{fee_exceptions}', 'false')`)
    try {
      eq((await svc.list({ scope: "all" })).total, 5)
      const s = await svc.summary({ scope: "all" })
      eq(s.total, 5)
      eq(s.enabled, false)
    } finally {
      await q(`UPDATE organization SET enabled_modules = jsonb_set(enabled_modules, '{fee_exceptions}', 'true')`)
    }
  })

  test("the pure standing rule on its own boundaries", () => {
    const e = (from: string, to: string | null) => ({ effectiveFrom: from, effectiveTo: to })
    eq(feeExceptionStatus(e("2027-03-11", null), TODAY), "scheduled")
    eq(feeExceptionStatus(e(TODAY, null), TODAY), "active")
    eq(feeExceptionStatus(e("2027-01-01", "2027-03-11"), TODAY), "active")
    eq(feeExceptionStatus(e("2027-01-01", TODAY), TODAY), "ended")
    eq(feeExceptionStatus(e("2027-01-01", "2027-03-09"), TODAY), "ended")
  })
})

describe("the add form's picker", () => {
  const names = (r: { students: { fullName: string }[] }) => r.students.map((s) => s.fullName)

  test("finds students with an active enrolment by name or number, inside the caller's branches only", async () => {
    eq(names(await svc.pickStudents({ scope: "all", search: "alice" })), ["Alice Perera"])
    eq(names(await svc.pickStudents({ scope: "all", search: "FX-4" })), ["Dinesh Bandara"])
    eq(names(await svc.pickStudents({ scope: "all", search: "  an " })), ["Chamari Fernando", "Dinesh Bandara", "Eshani Jayasinghe"])
    // Dinesh and Eshani are in branch B only
    eq(names(await svc.pickStudents({ scope: [bA], search: "Dinesh" })), [])
    eq(names(await svc.pickStudents({ scope: [bB], search: "Dinesh" })), ["Dinesh Bandara"])
    eq(names(await svc.pickStudents({ scope: [], search: "Alice" })), [])
    const row = (await svc.pickStudents({ scope: "all", search: "alice" })).students[0]!
    eq(Object.keys(row).sort(), ["fullName", "id", "studentNo"])
  })

  test("a search shorter than two characters finds nothing, and wildcards are plain characters", async () => {
    eq(names(await svc.pickStudents({ scope: "all", search: "a" })), [])
    eq(names(await svc.pickStudents({ scope: "all", search: " " })), [])
    eq(names(await svc.pickStudents({ scope: "all", search: "%%" })), [])
    eq(names(await svc.pickStudents({ scope: "all", search: "__" })), [])
  })

  test("a student whose only enrolment is not active is not offered, and one with several enrolments appears once", async () => {
    const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ('FX-9', 'Zed Dropped', '2012-01-01', 'active')`)
    await q(`INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, $3, 'dropped')`, [c1, s, f1])
    eq(names(await svc.pickStudents({ scope: "all", search: "Zed" })), [])
    await q(`INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, $3, 'active')`, [c1, s, f1])
    await q(`INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, $3, 'active')`, [c2, s, f2])
    eq(names(await svc.pickStudents({ scope: "all", search: "Zed" })), ["Zed Dropped"])
    // in branch A the student has the one active enrolment; the branch B one does not count there
    eq(names(await svc.pickStudents({ scope: [bA], search: "Zed" })), ["Zed Dropped"])
    await q(`DELETE FROM enrollment WHERE student_id = $1 AND course_id = $2`, [s, c1])
    eq(names(await svc.pickStudents({ scope: [bA], search: "Zed" })), [])
    const many = await svc.pickStudents({ scope: "all", search: "Zed", limit: 1 })
    eq(many.students.length, 1)
  })

  test("the number of students is held to 20, and at least 1", async () => {
    for (let i = 0; i < 25; i++) {
      const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, $2, '2012-01-01', 'active')`, [`PK-${i}`, `Pickable ${String(i).padStart(2, "0")}`])
      await q(`INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, $3, 'active')`, [c1, s, f1])
    }
    eq((await svc.pickStudents({ scope: "all", search: "Pickable" })).students.length, 8)
    eq((await svc.pickStudents({ scope: "all", search: "Pickable", limit: 100 })).students.length, 20)
    eq((await svc.pickStudents({ scope: "all", search: "Pickable", limit: 0 })).students.length, 1)
    eq(names(await svc.pickStudents({ scope: "all", search: "Pickable", limit: 3 })), ["Pickable 00", "Pickable 01", "Pickable 02"])
  })

  test("a student's enrolments: only active ones in the caller's branches, with the fee option, the class and the branch", async () => {
    const stu = String((await q(`SELECT id FROM student WHERE student_no = 'FX-1'`))[0]!.id)
    const all = (await svc.pickEnrollments({ scope: "all", studentId: stu })).enrollments
    eq(all.length, 1)
    eq(all[0]!.id, eA)
    eq(all[0]!.status, "active")
    eq(all[0]!.student, { id: stu, studentNo: "FX-1", fullName: "Alice Perera" })
    eq(all[0]!.course, { id: c1, name: "Fx Maths", branch: { id: bA, name: "Fx A" } })
    eq(all[0]!.feeStructure, { id: f1, name: "Maths monthly" })
    eq((await svc.pickEnrollments({ scope: [bB], studentId: stu })).enrollments, [])
    eq((await svc.pickEnrollments({ scope: [], studentId: stu })).enrollments, [])
    eq((await svc.pickEnrollments({ scope: [bA], studentId: stu })).enrollments.length, 1)
    // an enrolment with no fee option has none to show; a dropped one is not listed
    const s2 = await id(`INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ('FX-10', 'Nia NoFee', '2012-01-01', 'active')`)
    await q(`INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, NULL, 'active')`, [c1, s2])
    await q(`INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, $3, 'dropped')`, [c2, s2, f2])
    const nia = (await svc.pickEnrollments({ scope: "all", studentId: s2 })).enrollments
    eq(nia.length, 1)
    eq(nia[0]!.feeStructure, null)
    eq(nia[0]!.course.name, "Fx Maths")
  })
})
