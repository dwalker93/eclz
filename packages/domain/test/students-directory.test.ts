/**
 * The student directory: what a row carries, the filters and search, the total, the branch scope, the summary counts, and that no student response carries
 * the QR token (a credential: it marks attendance).
 */
import { afterAll, describe, test } from "bun:test"
import {
  ageOn,
  createAccessControlService,
  createStudentService,
} from "../src"
import { eq } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

await q(
  `UPDATE organization SET timezone = 'Asia/Colombo', guardian_required_below_age = 14`
)
const clock = { now: new Date("2027-03-10T10:00:00Z") }
const students = createStudentService(db, { now: () => clock.now })
const acl = createAccessControlService(db)
const root = await id(
  `INSERT INTO "user" (email, status) VALUES ('dir-root@example.com', 'active')`
)
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root })

const bA = await id(
  `INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Dir A')`
)
const bB = await id(
  `INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Dir B')`
)
const subject = await id(
  `INSERT INTO subject (name, code) VALUES ('Dir subject', 'dir')`
)
const mkCourse = (branchId: string, name: string) =>
  id(
    `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1, $2, $3, 'class', 'scheduled', 'active', true)`,
    [subject, branchId, name]
  )
const cA = await mkCourse(bA, "Dir class A")
const cB = await mkCourse(bB, "Dir class B")
const [g0, g1] = (await q(
  `SELECT id, name, stage FROM grade_level ORDER BY ordinal LIMIT 2`
)) as { id: string; name: string; stage: string }[]

let n = 0
/** A student written directly, so the date of birth, status and creation time are exactly what a test says. */
const make = async (
  name: string,
  o: {
    dob?: string
    status?: string
    created?: string
    branches?: string[]
    phone?: string
    email?: string
    linked?: boolean
  } = {}
) => {
  const userId = o.linked
    ? await id(
        `INSERT INTO "user" (email, status) VALUES ($1, 'active')`,
        [`dir-${++n}@example.com`]
      )
    : null
  const sid = await id(
    `INSERT INTO student (student_no, full_name, date_of_birth, status, created_at, contact_phone, contact_email, user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      `DIR-${++n}`,
      name,
      o.dob ?? "1990-01-01",
      o.status ?? "active",
      o.created ?? "2027-01-05T00:00:00Z",
      o.phone ?? null,
      o.email ?? null,
      userId,
    ]
  )
  const bs = o.branches ?? [bA]
  for (const [i, b] of bs.entries())
    await q(
      `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1, $2, $3)`,
      [sid, b, i === 0]
    )
  return sid
}
const grade = (sid: string, gradeId: string, from: string, to: string | null) =>
  q(
    `INSERT INTO student_level (student_id, grade_level_id, from_date, to_date, reason) VALUES ($1, $2, $3, $4, 'admission')`,
    [sid, gradeId, from, to]
  )
const enrol = (sid: string, courseId: string, status = "active") =>
  q(
    `INSERT INTO enrollment (course_id, student_id, status) VALUES ($1, $2, $3)`,
    [courseId, sid, status]
  )
const names = async (input: Parameters<typeof students.list>[0]) =>
  (await students.list(input)).students.map((s) => s.fullName)

const ana = await make("Ana Dir", {
  phone: "0771110001",
  email: "ana.dir@example.com",
  branches: [bA, bB],
})
await grade(ana, g0!.id, "2027-01-01", null)
await enrol(ana, cA)
await enrol(ana, cB)
const ben = await make("Ben Dir", { status: "suspended" })
await grade(ben, g1!.id, "2026-01-01", "2027-03-01") // ended before today
await enrol(ben, cA, "dropped")
const cal = await make("Cal Dir", { branches: [bB], linked: true })
await grade(cal, g1!.id, "2027-03-10", null) // starts today
await enrol(cal, cB)

describe("a directory row", () => {
  test("carries the grade today, primary branch, active enrolments in the caller's branches, contact, created date and login", async () => {
    const all = (await students.list({ scope: "all", search: "Dir" })).students
    const row = (nm: string) => all.find((r) => r.fullName === nm)!
    const a = row("Ana Dir")
    eq(
      [a.gradeName, a.gradeStage, a.primaryBranch, a.activeEnrolments],
      [g0!.name, g0!.stage, "Dir A", 2]
    )
    eq([a.contactPhone, a.contactEmail, a.portalLinked], ["0771110001", "ana.dir@example.com", false])
    eq(new Date(a.createdAt).toISOString(), "2027-01-05T00:00:00.000Z")
    // A grade that ended before today is not "today"; one that starts today is.
    eq([row("Ben Dir").gradeName, row("Ben Dir").activeEnrolments], [null, 0])
    eq([row("Cal Dir").gradeName, row("Cal Dir").portalLinked], [g1!.name, true])
    // A caller of branch A sees only A's enrolment of Ana, and Ana once although she is in two branches.
    const inA = (await students.list({ scope: [bA], search: "Ana" })).students
    eq(inA.map((r) => [r.fullName, r.activeEnrolments]), [["Ana Dir", 1]])
  })
})

describe("filters", () => {
  test("status, branch, grade (including none) and course narrow the list and the total together", async () => {
    eq(await names({ scope: "all", search: "Dir", status: "suspended" }), ["Ben Dir"])
    eq(await names({ scope: "all", search: "Dir", branchId: bB }), ["Ana Dir", "Cal Dir"])
    eq(await names({ scope: "all", search: "Dir", gradeLevelId: g0!.id }), ["Ana Dir"])
    eq(await names({ scope: "all", search: "Dir", gradeLevelId: g1!.id }), ["Cal Dir"])
    eq(await names({ scope: "all", search: "Dir", gradeLevelId: "none" }), ["Ben Dir"])
    eq(await names({ scope: "all", search: "Dir", courseId: cA }), ["Ana Dir"]) // Ben's enrolment is dropped
    eq(await names({ scope: "all", search: "Dir", courseId: cB }), ["Ana Dir", "Cal Dir"])
    eq(await names({ scope: "all", search: "Dir", branchId: bB, courseId: cB, gradeLevelId: g1!.id }), ["Cal Dir"])
    const r = await students.list({ scope: "all", search: "Dir", branchId: bB })
    eq([r.students.length, r.total], [2, 2])
  })

  test("a branch or course outside the caller's scope matches nothing", async () => {
    eq(await names({ scope: [bA], search: "Dir", branchId: bB }), [])
    eq(await names({ scope: [bA], search: "Dir", courseId: cB }), [])
    eq(await names({ scope: [bA], search: "Dir" }), ["Ana Dir", "Ben Dir"])
    eq(await names({ scope: [], search: "Dir" }), [])
    eq((await students.list({ scope: [], search: "Dir" })).total, 0)
    // The same branch spelled another way still matches its own scope, and a different branch still does not.
    const spelled = (id: string) => `{${id.toUpperCase()}}`
    eq(await names({ scope: [bA], search: "Dir", branchId: spelled(bA) }), ["Ana Dir", "Ben Dir"])
    eq(await names({ scope: [spelled(bA)], search: "Dir", branchId: bA }), ["Ana Dir", "Ben Dir"])
    eq(await names({ scope: [bA], search: "Dir", branchId: spelled(bB) }), [])
  })

  test("the total counts every match, whatever the page", async () => {
    const page = await students.list({ scope: "all", search: "Dir", limit: 1, offset: 1 })
    eq([page.students.map((s) => s.fullName), page.total], [["Ben Dir"], 3])
    const past = await students.list({ scope: "all", search: "Dir", limit: 10, offset: 10 })
    eq([past.students.length, past.total], [0, 3])
  })
})

describe("search", () => {
  test("matches email and a parent's phone as typed or as stored", async () => {
    eq(await names({ scope: "all", search: "ana.dir@" }), ["Ana Dir"])
    const parent = await id(
      `INSERT INTO guardian (full_name, phone, address) VALUES ('Dir Parent', '94775550123', '1 Road')`
    )
    await q(
      `INSERT INTO student_guardian (student_id, guardian_id, is_primary) VALUES ($1, $2, true)`,
      [ben, parent]
    )
    eq(await names({ scope: "all", search: "0775550123" }), ["Ben Dir"]) // typed with the leading 0
    eq(await names({ scope: "all", search: "94775550123" }), ["Ben Dir"])
    eq(await names({ scope: "all", search: "775550123" }), ["Ben Dir"])
    eq(await names({ scope: "all", search: "0779999999" }), [])
    // Still inside the caller's branches.
    eq(await names({ scope: [bB], search: "0775550123" }), [])
  })
})

describe("the summary", () => {
  test("counts the whole directory in scope: active, new this month in the organization's month, below the guardian age, with a login", async () => {
    const before = await students.summary({ scope: "all" })
    const adult = await make("Sum Adult", { created: "2027-02-10T00:00:00Z" })
    const exactly14 = await make("Sum Fourteen", { dob: "2013-03-10", created: "2027-03-02T00:00:00Z" })
    const almost14 = await make("Sum Thirteen", { dob: "2013-03-11", status: "suspended", created: "2027-02-28T19:00:00Z" }) // Colombo: 1 March
    const kid = await make("Sum Kid", { dob: "2015-05-05", status: "alumni", branches: [bB], linked: true })
    void adult; void exactly14; void almost14; void kid
    const after = await students.summary({ scope: "all" })
    eq(
      [
        after.total - before.total,
        after.active - before.active,
        after.newThisMonth - before.newThisMonth,
        after.belowGuardianAge - before.belowGuardianAge,
        after.portalLinked - before.portalLinked,
        after.guardianRequiredBelowAge,
      ],
      [4, 2, 2, 2, 1, 14]
    )
    // Cal and the kid are in branch B only, and both have a login; the kid is below the age.
    const inA = await students.summary({ scope: [bA] })
    eq(
      [
        after.total - inA.total,
        after.portalLinked - inA.portalLinked,
        after.belowGuardianAge - inA.belowGuardianAge,
      ],
      [2, 2, 1]
    )
    const none = await students.summary({ scope: [] })
    eq([none.total, none.active, none.newThisMonth, none.belowGuardianAge, none.portalLinked, none.guardianRequiredBelowAge], [0, 0, 0, 0, 0, 14])
  })

  test("the month the cards count is the organization's month on the organization's day, not UTC's", async () => {
    // 20:00 UTC on 31 March is 01:30 on 1 April in Colombo
    clock.now = new Date("2027-03-31T20:00:00Z")
    const before = await students.summary({ scope: "all" })
    await make("Month March", { created: "2027-03-15T05:00:00Z" })
    await make("Month April", { created: "2027-03-31T19:00:00Z" }) // 00:30 on 1 April in Colombo
    const after = await students.summary({ scope: "all" })
    eq([after.total - before.total, after.newThisMonth - before.newThisMonth], [2, 1])
    clock.now = new Date("2027-03-10T10:00:00Z")
  })

  test("the summary reads the organization once: its day and its counts share one zone snapshot", async () => {
    let selects = 0
    const counting = new Proxy(db, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver)
        if (key !== "select") return typeof value === "function" ? value.bind(target) : value
        return (...args: unknown[]) => {
          selects++
          return (value as (...a: unknown[]) => unknown).apply(target, args)
        }
      },
    }) as typeof db
    await createStudentService(counting, { now: () => clock.now }).summary({ scope: "all" })
    // the organization row, then the counts
    eq(selects, 2)
  })

  test("below the guardian age agrees with ageOn around the birthday, including 29 February", async () => {
    for (const today of ["2028-02-29", "2027-03-01", "2027-02-28", "2028-03-01", "2027-12-31"]) {
      const edge = new Date(`${today}T00:00:00Z`)
      for (let d = -3; d <= 3; d++) {
        const dob = new Date(Date.UTC(edge.getUTCFullYear() - 14, edge.getUTCMonth(), edge.getUTCDate() + d))
        await make(`Edge ${today} ${d}`, { dob: dob.toISOString().slice(0, 10) })
      }
      clock.now = new Date(`${today}T10:00:00Z`)
      const expected = (await q(`SELECT date_of_birth::text AS d FROM student`)).filter(
        (r) => ageOn(String(r.d), today) < 14
      ).length
      eq((await students.summary({ scope: "all" })).belowGuardianAge, expected, today)
    }
    clock.now = new Date("2027-03-10T10:00:00Z")
  })
})

describe("the QR token stays out of every student response", () => {
  test("register, get, update (changed and unchanged) and grant login return no qrToken, and the stored token still works", async () => {
    const r = await students.register({
      actor: root,
      fullName: "Token Adult",
      dateOfBirth: "1990-02-02",
      branchId: bA,
    })
    const stored = String((await q(`SELECT qr_token FROM student WHERE id = $1`, [r.student.id]))[0]!.qr_token)
    eq(stored.length >= 8, true)
    const g = await students.get({ studentId: r.student.id, scope: "all" })
    const changed = await students.update({ studentId: r.student.id, actor: root, schoolName: "S" })
    const same = await students.update({ studentId: r.student.id, actor: root })
    const granted = await students.grantLogin({ studentId: r.student.id, actor: root, username: "token-adult" })
    for (const body of [r, g, granted]) eq("qrToken" in body.student, false)
    for (const body of [r, g, changed, same, granted])
      eq(JSON.stringify(body).includes(stored), false)
    eq("qrToken" in changed, false)
    eq("qrToken" in same, false)
  })
})
