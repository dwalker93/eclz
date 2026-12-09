/**
 * Courses (reading, managing, creating programs): scope, what a row shows, which edits are allowed, the capacity and archive rules, and the one
 * transaction that makes a program with its intake, default fee and teacher.
 */
import { afterAll, beforeEach, describe, test } from "bun:test"
import {
  createAccessControlService,
  createBranchService,
  createCourseService,
  createEnrollmentService,
  createInvoicingService,
  createLecturerService,
  createSubjectService,
  ServiceError,
} from "../src"
import { eq, fails } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

const acl = createAccessControlService(db)
const courses = createCourseService(db)
const branches = createBranchService(db)
const subjects = createSubjectService(db)
const lecturers = createLecturerService(db)
const newUser = () =>
  id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [
    `u${Math.random().toString(36).slice(2)}@example.com`,
  ])
const root = await newUser()
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root })
const bA = (await branches.create({ actor: root, name: "Crs A" })).id
const bB = (await branches.create({ actor: root, name: "Crs B" })).id
const subj = await subjects.create({
  actor: root,
  name: "Course subject",
  code: "cs",
})
// No built-in role except root_admin holds courses.manage, so a branch manager is a custom role.
await q(
  `INSERT INTO role (name, description) VALUES ('course_manager', 'custom')`
)
await q(
  `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'course_manager' AND p.code = 'courses.manage'`
)
const managerA = await newUser()
await acl.assignRole({
  userId: managerA,
  roleName: "course_manager",
  branchId: bA,
  actor: root,
})
const counselorA = await newUser()
await acl.assignRole({
  userId: counselorA,
  roleName: "student_counselor",
  branchId: bA,
  actor: root,
})
const audit = async (action: string) =>
  Number(
    (
      await q(`SELECT count(*)::int AS c FROM audit_log WHERE action = $1`, [
        action,
      ])
    )[0]!.c
  )

const mk = (branchId: string, name: string, extra = "", status = "active") =>
  id(
    `INSERT INTO course (subject_id, branch_id, name, kind, status${extra ? ", capacity" : ""}) VALUES ($1, $2, $3, 'class', $4${extra ? ", " + extra : ""})`,
    [subj.id, branchId, name, status]
  )
const enrol = async (courseId: string, status = "active") => {
  const sid = await id(
    `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'S', '2010-01-01', 'active')`,
    [`CR-${Math.random().toString(36).slice(2)}`]
  )
  await q(
    `INSERT INTO enrollment (course_id, student_id, status) VALUES ($1, $2, $3)`,
    [courseId, sid, status]
  )
}

const cA = await mk(bA, "Alpha class")
const cB = await mk(bB, "Beta class")

describe("reading", () => {
  test("branch staff see only their branches' courses; all-branches staff see all; a user with no staff role is refused", async () => {
    eq(
      (await courses.list({ actor: counselorA })).map((c) => c.name),
      ["Alpha class"]
    )
    const all = (await courses.list({ actor: root })).map((c) => c.name)
    eq(all.includes("Alpha class") && all.includes("Beta class"), true)
    await fails("forbidden", async () =>
      courses.list({ actor: await newUser() })
    )
    eq((await courses.get({ actor: counselorA, courseId: cA })).id, cA)
    await fails("not_found", () =>
      courses.get({ actor: counselorA, courseId: cB })
    ) // another branch looks like no course
    await fails("not_found", () =>
      courses.get({
        actor: root,
        courseId: "00000000-0000-4000-8000-000000000000",
      })
    )
  })

  test("a lecturer role grants no branch: counselor at A who is also a lecturer at B sees A only", async () => {
    await q(
      `UPDATE organization SET enabled_modules = COALESCE(enabled_modules, '{}'::jsonb) || '{"lecturer_portal": true}'::jsonb`
    )
    const mixed = await newUser()
    await q(
      `INSERT INTO lecturer (user_id, full_name, portal_enabled) VALUES ($1, 'Mixed Teacher', true)`,
      [mixed]
    )
    await acl.assignRole({
      userId: mixed,
      roleName: "student_counselor",
      branchId: bA,
      actor: root,
    })
    await acl.assignRole({
      userId: mixed,
      roleName: "lecturer",
      branchId: bB,
      actor: root,
    })
    const seen = (await courses.list({ actor: mixed })).map((c) => c.name)
    eq(seen.includes("Alpha class") && !seen.includes("Beta class"), true)
  })

  test("a row carries subject, branch, grades in order, lecturers primary first, and active enrolments only", async () => {
    const grades = await q(
      `SELECT id FROM grade_level ORDER BY ordinal LIMIT 2`
    )
    const c = await mk(bA, "Detailed class")
    await q(
      `INSERT INTO course_grade_level (course_id, grade_level_id) VALUES ($1, $2), ($1, $3)`,
      [c, grades[1]!.id, grades[0]!.id]
    )
    const l1 = await lecturers.create({
      actor: root,
      fullName: "Amy Second",
      branchIds: [bA],
    })
    const l2 = await lecturers.create({
      actor: root,
      fullName: "Zed Primary",
      branchIds: [bA],
    })
    await q(
      `INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1, $2, false, 40), ($1, $3, true, 60)`,
      [c, l1.id, l2.id]
    )
    await enrol(c)
    await enrol(c, "dropped")
    const row = await courses.get({ actor: root, courseId: c })
    eq(
      [row.subject.name, row.subject.code, row.branch.name],
      ["Course subject", "CS", "Crs A"]
    )
    eq(
      row.grades.map((g) => g.ordinal),
      [1, 2]
    )
    eq(
      row.lecturers.map((l) => [l.fullName, l.isPrimary]),
      [
        ["Zed Primary", true],
        ["Amy Second", false],
      ]
    )
    eq(row.activeEnrollments, 1)
  })
})

describe("updating", () => {
  test("needs courses.manage in the course's branch", async () => {
    await fails("forbidden", () =>
      courses.update({ actor: counselorA, courseId: cA, name: "No" })
    )
    await fails("forbidden", () =>
      courses.update({ actor: managerA, courseId: cB, name: "Other branch" })
    )
    eq(
      (
        await courses.update({
          actor: managerA,
          courseId: cA,
          name: "Alpha class",
        })
      ).id,
      cA
    )
  })

  test("name, capacity, delivery mode and batch label change on their own; nothing changed writes no audit", async () => {
    const c = await mk(bA, "Editable class")
    const before = await audit("course.update")
    await courses.update({
      actor: root,
      courseId: c,
      name: "Editable class",
      capacity: null,
      deliveryMode: "physical",
    })
    eq(await audit("course.update"), before)
    const r = await courses.update({
      actor: root,
      courseId: c,
      name: "  Edited   class ",
      capacity: 30,
      deliveryMode: "hybrid",
      batchLabel: " 2027 A/L ",
    })
    eq(
      [r.name, r.capacity, r.deliveryMode, r.batchLabel],
      ["Edited class", 30, "hybrid", "2027 A/L"]
    )
    eq(await audit("course.update"), before + 1)
    const cleared = await courses.update({
      actor: root,
      courseId: c,
      capacity: null,
      batchLabel: "  ",
    })
    eq(
      [cleared.capacity, cleared.batchLabel, cleared.name],
      [null, null, "Edited class"]
    )
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, name: "  " })
    )
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, name: "x".repeat(121) })
    )
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, capacity: 0 })
    )
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, capacity: 2.5 })
    )
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, deliveryMode: "teleport" })
    )
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, batchLabel: "b".repeat(51) })
    )
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, status: "paused" })
    )
    await fails("not_found", () =>
      courses.update({
        actor: root,
        courseId: "00000000-0000-4000-8000-000000000000",
        name: "Ghost",
      })
    )
  })

  test("a partial change (the name only) leaves every omitted field as it was", async () => {
    const c = await mk(bA, "Partial class", "9")
    await courses.update({
      actor: root,
      courseId: c,
      deliveryMode: "hybrid",
      batchLabel: "Batch 7",
      status: "active",
    })
    const r = await courses.update({
      actor: root,
      courseId: c,
      name: "Partial renamed",
    })
    eq(
      [r.name, r.capacity, r.deliveryMode, r.batchLabel, r.status],
      ["Partial renamed", 9, "hybrid", "Batch 7", "active"]
    )
  })

  test("capacity cannot drop below the active enrolments (ended ones do not count)", async () => {
    const c = await mk(bA, "Capped class", "5")
    await enrol(c)
    await enrol(c)
    await enrol(c, "dropped")
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, capacity: 1 })
    )
    // a refused change leaves the capacity as it was, and records nothing
    eq(
      (await q(`SELECT capacity FROM course WHERE id = $1`, [c]))[0]!.capacity,
      5
    )
    eq(
      (await courses.update({ actor: root, courseId: c, capacity: 2 }))
        .capacity,
      2
    )
    eq(
      (await courses.update({ actor: root, courseId: c, capacity: null }))
        .capacity,
      null
    )
  })

  test("status moves along draft, active, closed and archived; archived is final and needs no active enrolments", async () => {
    const c = await mk(bA, "Lifecycle class", "", "draft")
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, status: "closed" })
    ) // draft cannot skip to closed
    eq(
      (await courses.update({ actor: root, courseId: c, status: "active" }))
        .status,
      "active"
    )
    eq(
      (await courses.update({ actor: root, courseId: c, status: "active" }))
        .status,
      "active"
    ) // same status is fine
    eq(
      (await courses.update({ actor: root, courseId: c, status: "closed" }))
        .status,
      "closed"
    )
    eq(
      (await courses.update({ actor: root, courseId: c, status: "active" }))
        .status,
      "active"
    ) // reopen
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, status: "draft" })
    )
    await enrol(c)
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, status: "archived" })
    )
    await q(`UPDATE enrollment SET status = 'completed' WHERE course_id = $1`, [
      c,
    ])
    eq(
      (await courses.update({ actor: root, courseId: c, status: "archived" }))
        .status,
      "archived"
    )
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, status: "active" })
    )
    await fails("invalid_input", () =>
      courses.update({ actor: root, courseId: c, status: "closed" })
    )
    // an archived course can still be renamed
    eq(
      (
        await courses.update({
          actor: root,
          courseId: c,
          name: "Lifecycle (old)",
        })
      ).name,
      "Lifecycle (old)"
    )
  })
})

// Program creation fixtures (module level: describe callbacks cannot await).
// A fixed clock and a UTC organization make the rate's effective day exact.
const clock = new Date("2027-03-01T06:00:00Z")
const programs = createCourseService(db, { now: () => clock })
const enrolments = createEnrollmentService(db, { now: () => clock })
await q(`UPDATE organization SET timezone = 'UTC'`)
await q(
  `INSERT INTO role (name, description) VALUES ('program_manager', 'custom')`
)
await q(
  `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'program_manager' AND p.code IN ('courses.manage', 'fees.manage')`
)
const pmA = await newUser()
await acl.assignRole({
  userId: pmA,
  roleName: "program_manager",
  branchId: bA,
  actor: root,
})
await q(`INSERT INTO role (name, description) VALUES ('fee_manager', 'custom')`)
await q(
  `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'fee_manager' AND p.code = 'fees.manage'`
)
const feeOnlyA = await newUser()
await acl.assignRole({
  userId: feeOnlyA,
  roleName: "fee_manager",
  branchId: bA,
  actor: root,
})
const teacherA = await lecturers.create({
  actor: root,
  fullName: "Program Teacher",
  branchIds: [bA],
})
const count = async (text: string, params: unknown[] = []) =>
  Number((await q(text, params))[0]!.c)
const base = {
  branchId: bA,
  subjectId: subj.id,
  deliveryMode: "online",
  fee: { amount: "45000.00", accessDurationMonths: 6 },
}
const scheduled = (name: string, extra: Record<string, unknown> = {}) => ({
  actor: root,
  name,
  learningMode: "scheduled",
  intake: {
    name: "March 2027 intake",
    startsOn: "2027-03-15",
    endsOn: "2027-09-15",
    capacity: 20,
  },
  ...base,
  ...extra,
})
const selfPaced = (name: string, extra: Record<string, unknown> = {}) => ({
  actor: root,
  name,
  learningMode: "self_paced",
  ...base,
  ...extra,
})
const none = async (name: string) => {
  eq(
    await count(`SELECT count(*)::int AS c FROM course WHERE name = $1`, [
      name,
    ]),
    0,
    `no course ${name}`
  )
}

describe("creating a program", () => {
  test("a scheduled program is made with its intake, default fee, rate and teacher, and three audit rows", async () => {
    const before = [
      await audit("course.create"),
      await audit("fee_structure.create"),
      await audit("fee_rate.create"),
    ]
    const made = await programs.createProgram(
      scheduled("Photography Basics", {
        capacity: 25,
        lecturerId: teacherA.id,
        fee: {
          name: "Photography package",
          amount: "45000",
          accessDurationMonths: 6,
        },
      })
    )
    const c = made.course
    eq(
      [
        c.name,
        c.kind,
        c.learningMode,
        c.deliveryMode,
        c.attendanceEnabled,
        c.capacity,
        c.status,
        c.term,
        c.group,
      ],
      [
        "Photography Basics",
        "program",
        "scheduled",
        "online",
        true,
        25,
        "draft",
        null,
        null,
      ]
    )
    eq(
      c.lecturers.map((l) => [l.fullName, l.isPrimary, l.sharePercent]),
      [["Program Teacher", true, "100.00"]]
    )
    eq(c.grades, [])
    const it = (
      await q(
        `SELECT name, starts_on, ends_on, capacity, status FROM intake WHERE course_id = $1`,
        [c.id]
      )
    )[0]!
    eq(
      [it.name, it.starts_on, it.ends_on, it.capacity, it.status],
      ["March 2027 intake", "2027-03-15", "2027-09-15", 20, "open"]
    )
    eq(
      made.intake?.id,
      String(
        (await q(`SELECT id FROM intake WHERE course_id = $1`, [c.id]))[0]!.id
      )
    )
    const fs = await q(`SELECT * FROM fee_structure WHERE course_id = $1`, [
      c.id,
    ])
    eq(fs.length, 1)
    eq(
      [
        fs[0]!.name,
        fs[0]!.branch_id,
        fs[0]!.intake_id,
        fs[0]!.is_default,
        fs[0]!.is_active,
        fs[0]!.billing_type,
        fs[0]!.frequency,
        fs[0]!.access_duration_months,
        fs[0]!.overdue_grace_days,
        fs[0]!.overdue_action,
      ],
      [
        "Photography package",
        bA,
        null,
        true,
        true,
        "one_time_package",
        null,
        6,
        null,
        null,
      ]
    )
    const rates = await q(
      `SELECT amount, grade_level_id, effective_from, effective_to FROM fee_rate WHERE fee_structure_id = $1`,
      [fs[0]!.id]
    )
    eq(
      rates.map((r) => [
        r.amount,
        r.grade_level_id,
        r.effective_from,
        r.effective_to,
      ]),
      [["45000.00", null, "2027-03-01", null]]
    )
    eq(
      [made.fee.amount, made.fee.effectiveFrom, made.fee.name],
      ["45000.00", "2027-03-01", "Photography package"]
    )
    eq(await audit("course.create"), before[0]! + 1)
    eq(await audit("fee_structure.create"), before[1]! + 1)
    eq(await audit("fee_rate.create"), before[2]! + 1)
    const logged = (
      await q(
        `SELECT actor_user_id, entity_id, after_data FROM audit_log WHERE action = 'course.create' AND entity_id = $1`,
        [c.id]
      )
    )[0]!
    eq(
      [
        logged.actor_user_id,
        (logged.after_data as { intakeId: string }).intakeId,
        (logged.after_data as { feeStructureId: string }).feeStructureId,
      ],
      [root, made.intake!.id, made.fee.structureId]
    )
  })

  test("a self-paced program has attendance off, no intake, lifetime access without months, and no teacher when none is chosen", async () => {
    const made = await programs.createProgram(
      selfPaced("Self paced Design", {
        status: "active",
        fee: { amount: "12000.50" },
      })
    )
    eq(
      [
        made.course.attendanceEnabled,
        made.course.status,
        made.course.lecturers,
        made.intake,
      ],
      [false, "active", [], null]
    )
    eq(
      await count(
        `SELECT count(*)::int AS c FROM intake WHERE course_id = $1`,
        [made.course.id]
      ),
      0
    )
    const fs = (
      await q(
        `SELECT name, access_duration_months FROM fee_structure WHERE course_id = $1`,
        [made.course.id]
      )
    )[0]!
    eq(
      [fs.name, fs.access_duration_months],
      ["Course subject programme package", null]
    ) // the name defaults from the subject
    eq(made.fee.amount, "12000.50")
    await fails("invalid_input", () =>
      programs.createProgram(
        selfPaced("Self paced with intake", {
          intake: { name: "x", startsOn: "2027-04-01" },
        })
      )
    )
    await none("Self paced with intake")
  })

  test("the new program's default fee is what enrolment picks: an active scheduled program enrols into its intake with the package invoice and access end", async () => {
    const made = await programs.createProgram(
      scheduled("Enrolment Wiring", {
        status: "active",
        fee: { amount: "30000", accessDurationMonths: 3 },
      })
    )
    const sid = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'Wiring Student', '1999-01-01', 'active')`,
      [`W-${Math.random().toString(36).slice(2)}`]
    )
    const r = await enrolments.enrollStudent({
      courseId: made.course.id,
      studentId: sid,
      intakeId: made.intake!.id,
    })
    eq(r.enrollment.feeStructureId, made.fee.structureId)
    eq(
      [r.enrollment.accessStartsOn, r.enrollment.accessEndsOn],
      ["2027-03-01", "2027-06-01"]
    )
    const items = await q(
      `SELECT kind, amount FROM invoice_item WHERE invoice_id = $1`,
      [r.invoiceId]
    )
    eq(
      items.map((i) => [i.kind, i.amount]),
      [["package_fee", "30000.00"]]
    )
  })

  test("a new program starts as a draft unless made active, and a draft takes no enrolment yet", async () => {
    const made = await programs.createProgram(selfPaced("Draft program"))
    eq(made.course.status, "draft")
    const sid = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'Draft Student', '1999-01-01', 'active')`,
      [`D-${Math.random().toString(36).slice(2)}`]
    )
    await fails("course_not_open", () =>
      enrolments.enrollStudent({ courseId: made.course.id, studentId: sid })
    )
  })

  test("it needs courses.manage and fees.manage in the chosen branch", async () => {
    await fails("forbidden", async () =>
      programs.createProgram(scheduled("By counselor", { actor: counselorA }))
    )
    await fails("forbidden", async () =>
      programs.createProgram(
        scheduled("By course manager only", { actor: managerA })
      )
    ) // courses.manage without fees.manage
    await fails("forbidden", async () =>
      programs.createProgram(
        scheduled("By fee manager only", { actor: feeOnlyA })
      )
    ) // fees.manage without courses.manage
    await fails("forbidden", async () =>
      programs.createProgram(
        scheduled("Other branch", { actor: pmA, branchId: bB })
      )
    )
    await fails("forbidden", async () =>
      programs.createProgram(
        scheduled("No staff role", { actor: await newUser() })
      )
    )
    for (const n of [
      "By counselor",
      "By course manager only",
      "By fee manager only",
      "Other branch",
      "No staff role",
    ])
      await none(n)
    eq(
      (
        await programs.createProgram(
          scheduled("By program manager", { actor: pmA })
        )
      ).course.branch.id,
      bA
    )
  })

  test("the teacher must teach at the branch; a refusal leaves no course, intake, fee or audit row behind", async () => {
    const elsewhere = await lecturers.create({
      actor: root,
      fullName: "Teaches at B",
      branchIds: [bB],
    })
    const feeBefore = await count(
      `SELECT count(*)::int AS c FROM fee_structure`
    )
    const auditBefore = await audit("course.create")
    await fails("invalid_input", () =>
      programs.createProgram(
        scheduled("Wrong branch teacher", { lecturerId: elsewhere.id })
      )
    )
    await fails("invalid_input", () =>
      programs.createProgram(
        scheduled("Unknown teacher", {
          lecturerId: "00000000-0000-4000-8000-000000000000",
        })
      )
    )
    await none("Wrong branch teacher")
    await none("Unknown teacher")
    eq(await count(`SELECT count(*)::int AS c FROM fee_structure`), feeBefore)
    eq(await audit("course.create"), auditBefore)
  })

  test("a failure after several rows were written rolls everything back", async () => {
    await q(
      `CREATE FUNCTION program_boom() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$ LANGUAGE plpgsql`
    )
    await q(
      `CREATE TRIGGER fee_rate_boom BEFORE INSERT ON fee_rate FOR EACH ROW EXECUTE FUNCTION program_boom()`
    )
    const counts = async () => [
      await count(`SELECT count(*)::int AS c FROM course`),
      await count(`SELECT count(*)::int AS c FROM intake`),
      await count(`SELECT count(*)::int AS c FROM fee_structure`),
      await count(`SELECT count(*)::int AS c FROM course_lecturer`),
      await count(`SELECT count(*)::int AS c FROM audit_log`),
    ]
    const before = await counts()
    let thrown: unknown
    try {
      await programs.createProgram(
        scheduled("Rolled back", { lecturerId: teacherA.id })
      )
    } catch (e) {
      thrown = e
    } finally {
      await q(`DROP TRIGGER fee_rate_boom ON fee_rate`)
      await q(`DROP FUNCTION program_boom()`)
    }
    eq(
      thrown instanceof Error && !(thrown instanceof ServiceError),
      true,
      "the database error surfaces"
    )
    eq(await counts(), before)
    await none("Rolled back")
  })

  test("input is checked before anything is written", async () => {
    const bad = (
      label: string,
      extra: Record<string, unknown>,
      mode: "scheduled" | "self" = "scheduled"
    ) =>
      fails("invalid_input", () =>
        programs.createProgram(
          mode === "scheduled"
            ? scheduled(`Bad ${label}`, extra)
            : selfPaced(`Bad ${label}`, extra)
        )
      )
    const before = await count(`SELECT count(*)::int AS c FROM course`)
    await fails("invalid_input", () => programs.createProgram(scheduled("  ")))
    await fails("invalid_input", () =>
      programs.createProgram(scheduled("x".repeat(121)))
    )
    await bad("mode", { learningMode: "hybrid" })
    await bad("delivery", { deliveryMode: "teleport" })
    await bad("status closed", { status: "closed" })
    await bad("status archived", { status: "archived" })
    await bad("capacity zero", { capacity: 0 })
    await bad("capacity fraction", { capacity: 2.5 })
    await bad("branch id", { branchId: "not-a-uuid" })
    await bad("subject id", { subjectId: "not-a-uuid" })
    await bad("unknown branch", {
      branchId: "00000000-0000-4000-8000-000000000000",
    })
    await bad("unknown subject", {
      subjectId: "00000000-0000-4000-8000-000000000000",
    })
    for (const amount of [
      "0",
      "0.00",
      "-5",
      "1.234",
      "abc",
      "",
      "1e3",
      "10000000000.00",
      "12345678901234",
    ])
      await bad(`amount ${amount}`, { fee: { amount } })
    await bad("amount number", { fee: { amount: 5000 as unknown as string } })
    await bad("fee missing", { fee: undefined })
    for (const months of [0, -1, 2.5, 601])
      await bad(`months ${months}`, {
        fee: { amount: "100", accessDurationMonths: months },
      })
    await bad("fee name", { fee: { name: "n".repeat(121), amount: "100" } })
    await bad("intake missing", { intake: undefined })
    await bad("intake null", { intake: null })
    await bad("intake name", { intake: { name: " ", startsOn: "2027-03-15" } })
    await bad("intake start", { intake: { name: "I", startsOn: "2027-02-31" } })
    await bad("intake start format", {
      intake: { name: "I", startsOn: "15/03/2027" },
    })
    await bad("intake end", {
      intake: { name: "I", startsOn: "2027-03-15", endsOn: "2027-13-01" },
    })
    await bad("intake end before start", {
      intake: { name: "I", startsOn: "2027-03-15", endsOn: "2027-03-14" },
    })
    await bad("intake capacity", {
      intake: { name: "I", startsOn: "2027-03-15", capacity: 0 },
    })
    await bad(
      "self paced intake",
      { intake: { name: "I", startsOn: "2027-03-15" } },
      "self"
    )
    eq(await count(`SELECT count(*)::int AS c FROM course`), before)
    // boundaries that are fine: an intake of one day, no end date, the largest amount, blank fee name, a blank-string end date
    eq(
      (
        await programs.createProgram(
          scheduled("One day intake", {
            intake: {
              name: "One day",
              startsOn: "2027-03-15",
              endsOn: "2027-03-15",
            },
          })
        )
      ).intake?.endsOn,
      "2027-03-15"
    )
    eq(
      (
        await programs.createProgram(
          scheduled("Open ended intake", {
            intake: { name: "Open", startsOn: "2027-03-15", endsOn: "" },
          })
        )
      ).intake?.endsOn,
      null
    )
    eq(
      (
        await programs.createProgram(
          selfPaced("Largest fee", {
            fee: { name: "  ", amount: "9999999999.99" },
          })
        )
      ).fee.amount,
      "9999999999.99"
    )
  })

  test("two programs of one name are two programs (names are not unique, as for the other course screens)", async () => {
    await programs.createProgram(selfPaced("Twin"))
    await programs.createProgram(selfPaced("Twin"))
    eq(
      await count(`SELECT count(*)::int AS c FROM course WHERE name = 'Twin'`),
      2
    )
    eq(
      await count(
        `SELECT count(*)::int AS c FROM fee_structure f JOIN course c ON c.id = f.course_id WHERE c.name = 'Twin' AND f.is_default`
      ),
      2
    )
  })
})

// ---- Class setup (C11) ----
const gradeRows = await q(
  `SELECT id, name FROM grade_level ORDER BY ordinal LIMIT 4`
)
const [g1, g2, g3] = gradeRows
  .slice(0, 3)
  .map((r) => ({ id: String(r.id), name: String(r.name) })) as [
  { id: string; name: string },
  { id: string; name: string },
  { id: string; name: string },
]
const termId = await id(
  `INSERT INTO academic_term (name, starts_on, ends_on) VALUES ('Class Term 2027', '2027-01-01', '2027-12-31')`
)
const SLOT = {
  weekday: 6,
  startsAt: "08:00",
  endsAt: "10:00",
  room: " Hall   A ",
}
/** Every grade row has its own slot; a row given without one gets the Saturday slot. */
const setup = (extra: Record<string, unknown> = {}) => {
  const rows = (extra.grades as Record<string, unknown>[] | undefined) ?? [
    { gradeLevelId: g1.id, amount: "1000.00" },
    { gradeLevelId: g2.id, amount: "1200", capacity: 25 },
  ]
  return {
    actor: root,
    branchId: bA,
    subjectId: subj.id,
    termId,
    deliveryMode: "physical",
    frequency: "monthly",
    ...extra,
    grades: rows.map((r) => ({ slot: SLOT, ...r })),
  } as never as Parameters<typeof programs.createClasses>[0]
}
const classCounts = async () => [
  await count(`SELECT count(*)::int AS c FROM course_group`),
  await count(`SELECT count(*)::int AS c FROM course`),
  await count(`SELECT count(*)::int AS c FROM course_grade_level`),
  await count(`SELECT count(*)::int AS c FROM fee_structure`),
  await count(`SELECT count(*)::int AS c FROM fee_rate`),
  await count(`SELECT count(*)::int AS c FROM schedule_slot`),
  await count(`SELECT count(*)::int AS c FROM course_lecturer`),
  await count(`SELECT count(*)::int AS c FROM audit_log`),
]

describe("class setup", () => {
  // The timetable refuses a clash with an existing slot, so each test starts from an empty timetable (the default slot is shared by all of them).
  beforeEach(async () => {
    await q(`DELETE FROM schedule_slot`)
  })

  test("one group and one class per grade, each with its own price, grade, slot, fee and teacher, and a full audit trail", async () => {
    const before = {
      group: await audit("course_group.create"),
      course: await audit("course.create"),
      fs: await audit("fee_structure.create"),
      fr: await audit("fee_rate.create"),
    }
    const made = await programs.createClasses(
      setup({ batchLabel: " 2027 batch ", lecturerId: teacherA.id })
    )
    eq(made.group.name, "Crs A Course subject — Class Term 2027")
    eq(made.group.batchLabel, "2027 batch")
    eq(
      made.classes.map((c) => c.course.name),
      [
        `${g1.name} Course subject — Saturday`,
        `${g2.name} Course subject — Saturday`,
      ]
    )
    eq(
      made.classes.map((c) => c.fee.amount),
      ["1000.00", "1200.00"]
    )
    for (const [i, c] of made.classes.entries()) {
      const k = c.course
      eq(
        [
          k.kind,
          k.learningMode,
          k.attendanceEnabled,
          k.status,
          k.deliveryMode,
          k.batchLabel,
          k.branch.id,
          k.subject.id,
        ],
        [
          "class",
          "scheduled",
          true,
          "draft",
          "physical",
          "2027 batch",
          bA,
          subj.id,
        ]
      )
      eq(
        [k.term?.id, k.group?.id, k.group?.name],
        [termId, made.group.id, made.group.name]
      )
      eq(
        k.grades.map((g) => g.id),
        [[g1, g2][i]!.id]
      )
      eq(k.capacity, i === 0 ? null : 25)
      eq(
        k.lecturers.map((l) => [l.id, l.isPrimary, l.sharePercent]),
        [[teacherA.id, true, "100.00"]]
      )
      const [fs] = await q(
        `SELECT billing_type, frequency, is_default, is_active, course_id, intake_id, branch_id, name, access_duration_months FROM fee_structure WHERE id = $1`,
        [c.fee.structureId]
      )
      eq(
        [
          fs!.billing_type,
          fs!.frequency,
          fs!.is_default,
          fs!.is_active,
          fs!.course_id,
          fs!.intake_id,
          fs!.branch_id,
          fs!.name,
          fs!.access_duration_months,
        ],
        [
          "recurring",
          "monthly",
          true,
          true,
          k.id,
          null,
          bA,
          "Course subject monthly fee",
          null,
        ]
      )
      const rates = await q(
        `SELECT grade_level_id, amount, effective_from, effective_to FROM fee_rate WHERE fee_structure_id = $1`,
        [c.fee.structureId]
      )
      eq(
        rates.map((r) => [
          r.grade_level_id,
          r.amount,
          r.effective_from,
          r.effective_to,
        ]),
        [[null, c.fee.amount, "2027-03-01", null]]
      )
      const slots = await q(
        `SELECT weekday, starts_at, ends_at, room, intake_id FROM schedule_slot WHERE course_id = $1`,
        [k.id]
      )
      eq(
        slots.map((s) => [
          s.weekday,
          String(s.starts_at).slice(0, 5),
          String(s.ends_at).slice(0, 5),
          s.room,
          s.intake_id,
        ]),
        [[6, "08:00", "10:00", "Hall A", null]]
      )
    }
    eq(await audit("course_group.create"), before.group + 1)
    eq(await audit("course.create"), before.course + 2)
    eq(await audit("fee_structure.create"), before.fs + 2)
    eq(await audit("fee_rate.create"), before.fr + 2)
  })

  test("per-term billing, a fee name, a group name, active status and no teacher are all honoured", async () => {
    const made = await programs.createClasses(
      setup({
        frequency: "per_term",
        feeName: " Term   fee ",
        groupName: " My   group ",
        status: "active",
        grades: [{ gradeLevelId: g3.id, amount: "2000.50" }],
      })
    )
    eq(
      [
        made.group.name,
        made.group.batchLabel,
        made.classes.length,
        made.classes[0]!.course.status,
        made.classes[0]!.course.lecturers,
      ],
      ["My group", null, 1, "active", []]
    )
    eq(
      [
        made.classes[0]!.fee.frequency,
        made.classes[0]!.fee.name,
        made.classes[0]!.fee.amount,
      ],
      ["per_term", "Term fee", "2000.50"]
    )
    const [fs] = await q(`SELECT frequency FROM fee_structure WHERE id = $1`, [
      made.classes[0]!.fee.structureId,
    ])
    eq(fs!.frequency, "per_term")
    const defaults = await programs.createClasses(
      setup({
        frequency: "per_term",
        grades: [
          { gradeLevelId: g1.id, amount: "10", slot: { ...SLOT, weekday: 2 } },
        ],
      })
    )
    eq(defaults.classes[0]!.fee.name, "Course subject term fee")
  })

  test("an active class takes enrolment: a student of its grade enrols, one of another grade needs an override and enrols into the same fee", async () => {
    const made = await programs.createClasses(setup({ status: "active" }))
    const [c1, c2] = made.classes
    const mkStudent = async (grade: string) => {
      const sid = await id(
        `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'Class Student', '2015-01-01', 'active')`,
        [`CL-${Math.random().toString(36).slice(2)}`]
      )
      await q(
        `INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1, $2, '2027-01-01')`,
        [sid, grade]
      )
      return sid
    }
    const own = await enrolments.enrollStudent({
      courseId: c1!.course.id,
      studentId: await mkStudent(g1.id),
    })
    eq(own.enrollment.feeStructureId, c1!.fee.structureId)
    const other = await mkStudent(g1.id)
    await fails("grade_not_allowed", () =>
      enrolments.enrollStudent({ courseId: c2!.course.id, studentId: other })
    )
    const over = await enrolments.enrollStudent({
      courseId: c2!.course.id,
      studentId: other,
      gradeOverride: { by: root, reason: "Moved up for the term" },
    })
    eq(over.enrollment.feeStructureId, c2!.fee.structureId)
  })

  test("it needs courses.manage and fees.manage in the chosen branch", async () => {
    const before = await classCounts()
    await fails("forbidden", async () =>
      programs.createClasses(setup({ actor: counselorA }))
    )
    await fails("forbidden", async () =>
      programs.createClasses(setup({ actor: managerA }))
    )
    await fails("forbidden", async () =>
      programs.createClasses(setup({ actor: feeOnlyA }))
    )
    await fails("forbidden", async () =>
      programs.createClasses(setup({ actor: pmA, branchId: bB }))
    )
    await fails("forbidden", async () =>
      programs.createClasses(setup({ actor: await newUser() }))
    )
    eq(await classCounts(), before)
    eq((await programs.createClasses(setup({ actor: pmA }))).classes.length, 2)
  })

  test("the teacher must teach at the branch; a refusal leaves nothing behind", async () => {
    const elsewhere = await lecturers.create({
      actor: root,
      fullName: "Class Teaches at B",
      branchIds: [bB],
    })
    const before = await classCounts()
    await fails("invalid_input", () =>
      programs.createClasses(setup({ lecturerId: elsewhere.id }))
    )
    await fails("invalid_input", () =>
      programs.createClasses(
        setup({ lecturerId: "00000000-0000-4000-8000-000000000000" })
      )
    )
    eq(await classCounts(), before)
  })

  test("a failure on a later row rolls back the group and every class", async () => {
    await q(
      `CREATE FUNCTION class_boom() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$ LANGUAGE plpgsql`
    )
    await q(
      `CREATE TRIGGER slot_boom BEFORE INSERT ON schedule_slot FOR EACH ROW WHEN (NEW.weekday = 6) EXECUTE FUNCTION class_boom()`
    )
    const before = await classCounts()
    let thrown: unknown
    try {
      // The first grade (Friday) is made completely; the failure comes on the second (Saturday), so everything the first one wrote must go too.
      await programs.createClasses(
        setup({
          lecturerId: teacherA.id,
          grades: [
            {
              gradeLevelId: g1.id,
              amount: "1000",
              slot: { ...SLOT, weekday: 5 },
            },
            {
              gradeLevelId: g2.id,
              amount: "1200",
              slot: { ...SLOT, weekday: 6 },
            },
          ],
        })
      )
    } catch (e) {
      thrown = e
    } finally {
      await q(`DROP TRIGGER slot_boom ON schedule_slot`)
      await q(`DROP FUNCTION class_boom()`)
    }
    eq(
      thrown instanceof Error && !(thrown instanceof ServiceError),
      true,
      "the database error surfaces"
    )
    eq(await classCounts(), before)
  })

  test("input is checked before anything is written", async () => {
    const before = await classCounts()
    const many: string[] = []
    const bad = async (extra: Record<string, unknown>, label: string) => {
      try {
        await fails("invalid_input", () => programs.createClasses(setup(extra)))
      } catch (e) {
        throw new Error(`${label}: ${(e as Error).message}`)
      }
    }
    const row = (o: Record<string, unknown> = {}) => ({
      gradeLevelId: g1.id,
      amount: "100",
      ...o,
    })
    await bad({ grades: [] }, "no grades")
    // Twenty-one grades that all exist, so only the limit can refuse them.
    const [{ stage }] = (await q(`SELECT stage FROM grade_level LIMIT 1`)) as [
      { stage: string },
    ]
    for (let i = 0; i < 21; i++)
      many.push(
        await id(
          `INSERT INTO grade_level (name, stage, ordinal) VALUES ($1, $2, $3)`,
          [`Extra grade ${i}`, stage, 1000 + i]
        )
      )
    await programs
      .createClasses(
        setup({
          grades: many.map((gradeLevelId) => ({ gradeLevelId, amount: "1" })),
        })
      )
      .then(
        () => {
          throw new Error("21 grades were accepted")
        },
        (e) =>
          eq(
            [e instanceof ServiceError, String((e as Error).message)],
            [true, "A setup makes at most 20 classes."]
          )
      )
    await programs.createClasses(setup({ grades: [row(), row()] })).then(
      () => {
        throw new Error("duplicate grade was accepted")
      },
      (e) =>
        eq(
          [e instanceof ServiceError, String((e as Error).message)],
          [true, "A grade can only be chosen once."]
        )
    )
    await bad(
      {
        grades: [row({ gradeLevelId: "00000000-0000-4000-8000-000000000000" })],
      },
      "unknown grade"
    )
    await bad({ grades: [row({ gradeLevelId: "nope" })] }, "junk grade id")
    for (const amount of [
      "0",
      "0.00",
      "-5",
      "abc",
      "1.234",
      "",
      "10000000000000",
    ])
      await bad({ grades: [row({ amount })] }, `amount ${amount}`)
    await bad({ grades: [row({ capacity: 0 })] }, "capacity 0")
    await bad({ grades: [row({ capacity: 1.5 })] }, "capacity fraction")
    await bad({ frequency: "weekly" }, "frequency")
    await bad({ status: "closed" }, "status")
    await bad({ deliveryMode: "telepathy" }, "delivery")
    await bad(
      { termId: "00000000-0000-4000-8000-000000000000" },
      "unknown term"
    )
    await bad({ termId: "nope" }, "junk term")
    await bad(
      { subjectId: "00000000-0000-4000-8000-000000000000" },
      "unknown subject"
    )
    await bad(
      { branchId: "00000000-0000-4000-8000-000000000000" },
      "unknown branch"
    )
    for (const weekday of [0, 8, 1.5])
      await bad(
        {
          grades: [
            row({ slot: { weekday, startsAt: "08:00", endsAt: "10:00" } }),
          ],
        },
        `weekday ${weekday}`
      )
    for (const [startsAt, endsAt] of [
      ["8:00", "10:00"],
      ["08:00", "24:00"],
      ["08:00", "08:00"],
      ["10:00", "08:00"],
      ["08:60", "10:00"],
      ["", ""],
    ])
      await bad(
        { grades: [row({ slot: { weekday: 1, startsAt, endsAt } })] },
        `times ${startsAt}-${endsAt}`
      )
    await bad(
      {
        grades: [
          row({
            slot: {
              weekday: 1,
              startsAt: "08:00",
              endsAt: "10:00",
              room: "r".repeat(61),
            },
          }),
        ],
      },
      "room"
    )
    await bad({ grades: [row({ slot: undefined })] }, "no slot at all")
    await bad(
      {
        grades: [
          row(),
          row({
            gradeLevelId: g2.id,
            slot: { weekday: 9, startsAt: "08:00", endsAt: "10:00" },
          }),
        ],
      },
      "only the second grade's slot is bad"
    )
    await bad({ groupName: "g".repeat(121) }, "group name")
    await bad({ batchLabel: "b".repeat(51) }, "batch label")
    eq(await classCounts(), before)
    eq(
      (
        await programs.createClasses(
          setup({
            grades: many
              .slice(0, 20)
              .map((gradeLevelId) => ({ gradeLevelId, amount: "1" })),
          })
        )
      ).classes.length,
      20
    )
    // Edges that are fine: the last minute of the day, a blank room, the largest price, 20 grades is the limit.
    const ok = await programs.createClasses(
      setup({
        grades: [
          row({
            amount: "9999999999.99",
            capacity: 1,
            slot: {
              weekday: 7,
              startsAt: "00:00",
              endsAt: "23:59",
              room: "  ",
            },
          }),
        ],
      })
    )
    eq(
      [
        ok.classes[0]!.fee.amount,
        ok.classes[0]!.course.capacity,
        ok.classes[0]!.course.name.endsWith("Sunday"),
      ],
      ["9999999999.99", 1, true]
    )
    const [slot] = await q(
      `SELECT room FROM schedule_slot WHERE course_id = $1`,
      [ok.classes[0]!.course.id]
    )
    eq(slot!.room, null)
  })

  test("each grade has its own day, times and room, or they share one", async () => {
    const own = await programs.createClasses(
      setup({
        grades: [
          {
            gradeLevelId: g1.id,
            amount: "1000",
            slot: {
              weekday: 2,
              startsAt: "16:00",
              endsAt: "18:00",
              room: " Lab  1 ",
            },
          },
          {
            gradeLevelId: g2.id,
            amount: "1200",
            slot: { weekday: 5, startsAt: "09:30", endsAt: "11:00" },
          },
          {
            gradeLevelId: g3.id,
            amount: "1500",
            slot: {
              weekday: 5,
              startsAt: "09:30",
              endsAt: "11:00",
              room: "Hall B",
            },
          },
        ],
      })
    )
    eq(
      own.classes.map((c) => c.course.name),
      [
        `${g1.name} Course subject — Tuesday`,
        `${g2.name} Course subject — Friday`,
        `${g3.name} Course subject — Friday`,
      ]
    )
    const slotsOf = async (courseId: string) =>
      (
        await q(
          `SELECT weekday, starts_at, ends_at, room, intake_id FROM schedule_slot WHERE course_id = $1`,
          [courseId]
        )
      ).map((r) => [
        r.weekday,
        String(r.starts_at).slice(0, 5),
        String(r.ends_at).slice(0, 5),
        r.room,
        r.intake_id,
      ])
    eq(await slotsOf(own.classes[0]!.course.id), [
      [2, "16:00", "18:00", "Lab 1", null],
    ])
    eq(await slotsOf(own.classes[1]!.course.id), [
      [5, "09:30", "11:00", null, null],
    ])
    eq(await slotsOf(own.classes[2]!.course.id), [
      [5, "09:30", "11:00", "Hall B", null],
    ])
    // Several grades in the same slot and room is allowed (a shared Art class): nothing here checks clashes.
    const shared = await programs.createClasses(
      setup({
        grades: [
          { gradeLevelId: g1.id, amount: "800" },
          { gradeLevelId: g2.id, amount: "800" },
          { gradeLevelId: g3.id, amount: "900" },
        ],
      })
    )
    for (const c of shared.classes)
      eq(await slotsOf(c.course.id), [[6, "08:00", "10:00", "Hall A", null]])
    eq(
      await count(
        `SELECT count(*)::int AS c FROM schedule_slot WHERE course_id = ANY($1::uuid[])`,
        [shared.classes.map((c) => c.course.id)]
      ),
      3
    )
  })

  test("two setups of one subject, term and grades are two sets of classes (names are not unique)", async () => {
    const one = await programs.createClasses(
      setup({
        groupName: "Twin group",
        grades: [{ gradeLevelId: g1.id, amount: "5" }],
      })
    )
    const two = await programs.createClasses(
      setup({
        groupName: "Twin group",
        grades: [
          { gradeLevelId: g1.id, amount: "5", slot: { ...SLOT, weekday: 3 } },
        ],
      })
    )
    eq(one.group.id === two.group.id, false)
    eq(
      await count(
        `SELECT count(*)::int AS c FROM course_group WHERE name = 'Twin group'`
      ),
      2
    )
  })

  test("a class set up after its term began is billed for that term: the rate starts on the term's first day", async () => {
    // The clock is 2027-03-01 and the term began 2027-01-01. A per-term invoice looks the rate up on the term's first day, so a rate starting today
    // would fail with rate_missing.
    const made = await programs.createClasses(
      setup({
        status: "active",
        frequency: "per_term",
        grades: [{ gradeLevelId: g1.id, amount: "3000" }],
      })
    )
    const c = made.classes[0]!
    eq(c.fee.effectiveFrom, "2027-01-01")
    const sid = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'Late Joiner', '2015-01-01', 'active')`,
      [`LJ-${Math.random().toString(36).slice(2)}`]
    )
    await q(
      `INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1, $2, '2027-01-01')`,
      [sid, g1.id]
    )
    const e = await enrolments.enrollStudent({
      courseId: c.course.id,
      studentId: sid,
    })
    const report = await createInvoicingService(db, {
      now: () => clock,
    }).generateRecurringInvoices({ enrollmentIds: [e.enrollment.id] })
    eq(report.failures, [])
    eq(report.invoicesCreated.length, 1)
    eq(
      (
        await q(
          `SELECT amount FROM invoice_item WHERE invoice_id = $1 AND kind = 'recurring_fee'`,
          [report.invoicesCreated[0]!.invoiceId]
        )
      ).map((r) => r.amount),
      ["3000.00"]
    )
  })

  test("a monthly class set up mid-month is billed for that whole month: its rate starts on the first of the month", async () => {
    const midClock = new Date("2027-03-15T06:00:00Z")
    const mid = createCourseService(db, { now: () => midClock })
    const made = await mid.createClasses(
      setup({
        status: "active",
        frequency: "monthly",
        grades: [{ gradeLevelId: g1.id, amount: "1200" }],
      })
    )
    const c = made.classes[0]!
    eq(c.fee.effectiveFrom, "2027-03-01")
    const sid = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'Mid Month', '2015-01-01', 'active')`,
      [`MM-${Math.random().toString(36).slice(2)}`]
    )
    await q(
      `INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1, $2, '2027-01-01')`,
      [sid, g1.id]
    )
    const e = await createEnrollmentService(db, {
      now: () => midClock,
    }).enrollStudent({ courseId: c.course.id, studentId: sid })
    const report = await createInvoicingService(db, {
      now: () => midClock,
    }).generateRecurringInvoices({ enrollmentIds: [e.enrollment.id] })
    eq(report.failures, [])
    eq(report.invoicesCreated.length, 1)
    eq(
      (
        await q(
          `SELECT amount, period_start::text AS p FROM invoice_item WHERE invoice_id = $1 AND kind = 'recurring_fee'`,
          [report.invoicesCreated[0]!.invoiceId]
        )
      ).map((r) => [r.amount, r.p]),
      [["1200.00", "2027-03-01"]]
    )
  })

  test("generated names fit the limit even when the branch and term names are long", async () => {
    const [{ id: tid }] = (await q(
      `INSERT INTO academic_term (name, starts_on, ends_on) VALUES ($1, '2028-01-01', '2028-12-31') RETURNING id`,
      ["T".repeat(120)]
    )) as [{ id: string }]
    const made = await programs.createClasses(
      setup({
        termId: tid,
        frequency: "per_term",
        grades: [{ gradeLevelId: g1.id, amount: "10" }],
      })
    )
    eq(made.group.name.length <= 120, true)
    eq(made.classes[0]!.course.name.length <= 120, true)
    eq(made.classes[0]!.fee.name.length <= 120, true)
  })

  test("generated names fit the limit however long the subject name is", async () => {
    const long = await subjects.create({
      actor: root,
      name: "S".repeat(100),
      code: "longname",
    })
    const [{ stage }] = (await q(`SELECT stage FROM grade_level LIMIT 1`)) as [
      { stage: string },
    ]
    const wide = await id(
      `INSERT INTO grade_level (name, stage, ordinal) VALUES ($1, $2, 2000)`,
      ["G".repeat(50), stage]
    )
    const made = await programs.createClasses(
      setup({
        subjectId: long.id,
        grades: [{ gradeLevelId: wide, amount: "10" }],
      })
    )
    const k = made.classes[0]!
    eq(
      k.course.name.length <= 120 &&
        k.course.name.endsWith(" — Saturday") &&
        k.course.name.includes("…"),
      true,
      k.course.name
    )
    eq(made.group.name.length <= 120 && k.fee.name.length <= 120, true)
  })

  test("the timetable is checked: a room or teacher already booked refuses the setup, and grades of one setup may share them", async () => {
    await programs.createClasses(setup({ lecturerId: teacherA.id }))
    const before = await classCounts()
    // Same room, same time, same branch.
    await fails("slot_clash", () =>
      programs.createClasses(
        setup({
          grades: [
            {
              gradeLevelId: g1.id,
              amount: "5",
              slot: { ...SLOT, room: "hall a" },
            },
          ],
        })
      )
    )
    // Same teacher at an overlapping time, in another room.
    await fails("slot_clash", () =>
      programs.createClasses(
        setup({
          lecturerId: teacherA.id,
          grades: [
            {
              gradeLevelId: g1.id,
              amount: "5",
              slot: {
                ...SLOT,
                startsAt: "09:00",
                endsAt: "11:00",
                room: "Lab 9",
              },
            },
          ],
        })
      )
    )
    eq(await classCounts(), before, "a refused setup leaves nothing behind")
    // Touching times are fine.
    await programs.createClasses(
      setup({
        lecturerId: teacherA.id,
        grades: [
          {
            gradeLevelId: g1.id,
            amount: "5",
            slot: { ...SLOT, startsAt: "10:00", endsAt: "11:00" },
          },
        ],
      })
    )
  })
})
