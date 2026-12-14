/**
 * The commission rules directory: a row's contents (names, standing), each filter, search with wildcards, the total and paging, ordering, the status rule on the
 * day's boundaries (and that the filter, the cards and the pure function agree), a non-UTC organization day, the cards (including lecturers with no active rule),
 * and the permission.
 */
import { afterAll, describe, test } from "bun:test"
import { commissionRuleStatus, createAccessControlService, createCommissionRuleService } from "../src"
import { eq, fails } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

await q(`UPDATE organization SET timezone = 'UTC', enabled_modules = jsonb_set(COALESCE(enabled_modules, '{}'::jsonb), '{commissions}', 'true')`)
const clock = { now: new Date("2027-03-10T10:00:00Z") }
const TODAY = "2027-03-10"
const svc = createCommissionRuleService(db, { now: () => clock.now })
const acl = createAccessControlService(db)

let n = 0
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`cd${++n}@example.com`])
const root = await newUser()
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root })
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
await q(`INSERT INTO role (name, description) VALUES ('cd_editor', 'custom')`)
await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'cd_editor' AND p.code = 'commissions.manage'`)
const branchEditor = await newUser()
await acl.assignRole({ userId: branchEditor, roleName: "cd_editor", branchId: b1, actor: root })

const lecA = await id(`INSERT INTO lecturer (full_name) VALUES ('Ada Lovelace')`)
const lecB = await id(`INSERT INTO lecturer (full_name) VALUES ('Bob_100% Smith')`)
const lecC = await id(`INSERT INTO lecturer (full_name) VALUES ('Cleo Patra')`)
const lecD = await id(`INSERT INTO lecturer (full_name) VALUES ('Dan Nobody')`)
const sci = await id(`INSERT INTO subject (name) VALUES ('Science')`)
const mat = await id(`INSERT INTO subject (name) VALUES ('Maths')`)
const g6 = String((await q(`SELECT id FROM grade_level ORDER BY ordinal LIMIT 1`))[0]!.id)
const g6Name = String((await q(`SELECT name FROM grade_level WHERE id = $1`, [g6]))[0]!.name)
const mkCourse = (name: string, status: string) =>
  id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status) VALUES ($1, $2, $3, 'class', 'scheduled', $4)`, [sci, b1, name, status])
const c1 = await mkCourse("CD Science G6", "active")
const cArchived = await mkCourse("CD Old class", "archived")

const rule = (lecturerId: string, scope: { c?: string; s?: string; g?: string }, calc: string, rate: string, from: string, to: string | null, createdAt = "2027-01-01") =>
  id(
    `INSERT INTO commission_rule (lecturer_id, course_id, subject_id, grade_level_id, calc_type, commission_rate, effective_from, effective_to, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz)`,
    [lecturerId, scope.c ?? null, scope.s ?? null, scope.g ?? null, calc, rate, from, to, createdAt],
  )
// Lecturer A: one rule in each scope and each standing on TODAY (2027-03-10).
const aDefault = await rule(lecA, {}, "percent", "20", "2027-01-01", null) // active
const aSubjectEndsToday = await rule(lecA, { s: sci }, "percent", "15", "2027-02-01", TODAY) // the end day is exclusive: ended today
const aCourseStartsToday = await rule(lecA, { c: c1 }, "fixed_per_student_month", "500", TODAY, null) // starts today: active
const aGradeTomorrow = await rule(lecA, { s: mat, g: g6 }, "percent", "10", "2027-03-11", null) // scheduled
const aSubjectEndsTomorrow = await rule(lecA, { s: mat }, "percent", "12", "2027-02-01", "2027-03-11") // still active today
const bScheduled = await rule(lecB, {}, "percent", "5", "2027-03-12", null) // scheduled
const cEnded = await rule(lecC, {}, "percent", "30", "2026-01-01", "2027-03-09") // ended yesterday
// Teaching: A has an active rule, B only a future one, C only an ended one but on an archived class, D none.
await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2), ($1,$3), ($1,$4)`, [c1, lecA, lecB, lecD])
await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`, [cArchived, lecC])

const list = (extra: Record<string, unknown> = {}) => svc.list({ actor: root, limit: 100, ...extra })
const ids = async (extra: Record<string, unknown> = {}) => (await list(extra)).rules.map((r) => r.id)
const sameSet = (got: string[], want: string[], msg?: string) => eq([...got].sort(), [...want].sort(), msg)

describe("a row", () => {
  test("carries its lecturer, course, subject and grade names and its standing", async () => {
    const { rules, total } = await list({ lecturerId: lecA })
    eq(total, 5)
    const by = new Map(rules.map((r) => [r.id, r]))
    const d = by.get(aDefault)!
    eq([d.lecturerName, d.courseName, d.subjectName, d.gradeLevelName, d.calcType, d.commissionRate, d.status], ["Ada Lovelace", null, null, null, "percent", "20.00", "active"])
    const c = by.get(aCourseStartsToday)!
    eq([c.courseId, c.courseName, c.subjectName, c.calcType, c.commissionRate], [c1, "CD Science G6", null, "fixed_per_student_month", "500.00"])
    const g = by.get(aGradeTomorrow)!
    eq([g.subjectName, g.gradeLevelName, g.status], ["Maths", g6Name, "scheduled"])
  })
})

describe("standing on the organization's day", () => {
  test("starts today is active, ends today is ended, starts tomorrow is scheduled, ends tomorrow is still active", async () => {
    const by = new Map((await list()).rules.map((r) => [r.id, r.status]))
    eq(by.get(aCourseStartsToday), "active")
    eq(by.get(aSubjectEndsToday), "ended")
    eq(by.get(aGradeTomorrow), "scheduled")
    eq(by.get(aSubjectEndsTomorrow), "active")
    eq(by.get(cEnded), "ended")
  })

  test("the pure function, the filter and the cards agree", async () => {
    const all = (await list()).rules
    for (const r of all) eq(r.status, commissionRuleStatus(r, TODAY), `row ${r.id}`)
    for (const s of ["active", "scheduled", "ended"] as const) {
      const filtered = await list({ status: s })
      sameSet(filtered.rules.map((r) => r.id), all.filter((r) => r.status === s).map((r) => r.id), `filter ${s}`)
      eq(filtered.total, all.filter((r) => r.status === s).length)
    }
    const cards = await svc.summary({ actor: root })
    eq([cards.total, cards.active, cards.scheduled, cards.ended], [all.length, 3, 2, 2])
  })

  test("the pure function on its boundaries", () => {
    eq(commissionRuleStatus({ effectiveFrom: "2027-03-10", effectiveTo: null }, TODAY), "active")
    eq(commissionRuleStatus({ effectiveFrom: "2027-03-11", effectiveTo: null }, TODAY), "scheduled")
    eq(commissionRuleStatus({ effectiveFrom: "2027-01-01", effectiveTo: TODAY }, TODAY), "ended")
    eq(commissionRuleStatus({ effectiveFrom: "2027-01-01", effectiveTo: "2027-03-11" }, TODAY), "active")
  })

  test("uses the organization's time zone, not the server's", async () => {
    await q(`UPDATE organization SET timezone = 'Asia/Colombo'`)
    clock.now = new Date("2027-03-10T20:00:00Z") // 01:30 on the 11th in Colombo
    try {
      const by = new Map((await list()).rules.map((r) => [r.id, r.status]))
      eq(by.get(aGradeTomorrow), "active", "the 11th has begun in Colombo")
      eq(by.get(aSubjectEndsTomorrow), "ended", "its end day, the 11th, has come")
      const cards = await svc.summary({ actor: root })
      eq([cards.active, cards.scheduled, cards.ended], [3, 1, 3])
    } finally {
      await q(`UPDATE organization SET timezone = 'UTC'`)
      clock.now = new Date("2027-03-10T10:00:00Z")
    }
  })
})

describe("filters", () => {
  test("scope, calculation type and lecturer", async () => {
    sameSet(await ids({ scope: "course" }), [aCourseStartsToday])
    sameSet(await ids({ scope: "subject_grade" }), [aGradeTomorrow])
    sameSet(await ids({ scope: "subject" }), [aSubjectEndsToday, aSubjectEndsTomorrow])
    sameSet(await ids({ scope: "default" }), [aDefault, bScheduled, cEnded])
    sameSet(await ids({ calcType: "fixed_per_student_month" }), [aCourseStartsToday])
    eq((await list({ calcType: "percent" })).total, 6)
    sameSet(await ids({ lecturerId: lecB }), [bScheduled])
  })

  test("activeOn keeps the rules that apply on that day (end exclusive)", async () => {
    sameSet(await ids({ lecturerId: lecA, activeOn: "2027-03-10" }), [aDefault, aCourseStartsToday, aSubjectEndsTomorrow])
    sameSet(await ids({ lecturerId: lecA, activeOn: "2027-02-15" }), [aDefault, aSubjectEndsToday, aSubjectEndsTomorrow])
    await fails("invalid_input", () => list({ activeOn: "2027-02-31" }))
  })

  test("search by lecturer name, trimmed and case-insensitive, wildcards taken literally", async () => {
    sameSet(await ids({ search: "  lovelace " }), (await list({ lecturerId: lecA })).rules.map((r) => r.id))
    sameSet(await ids({ search: "BOB" }), [bScheduled])
    sameSet(await ids({ search: "_" }), [bScheduled], "an underscore matches only a name with an underscore")
    sameSet(await ids({ search: "%" }), [bScheduled], "a percent sign matches only a name with one")
    eq((await list({ search: "100%" })).total, 1)
    eq((await list({ search: "zzz" })).total, 0)
  })

  test("filters combine", async () => {
    sameSet(await ids({ lecturerId: lecA, status: "active", scope: "subject" }), [aSubjectEndsTomorrow])
  })
})

describe("order, paging and the total", () => {
  test("newest start first, the total ignores the page", async () => {
    const page1 = await list({ limit: 3 })
    eq(page1.rules.length, 3)
    eq(page1.total, 7)
    eq(page1.rules.map((r) => r.effectiveFrom), ["2027-03-12", "2027-03-11", "2027-03-10"])
    const page2 = await list({ limit: 3, offset: 3 })
    eq(page2.rules.map((r) => r.effectiveFrom), ["2027-02-01", "2027-02-01", "2027-01-01"])
    eq((await list({ limit: 3, offset: 6 })).rules.map((r) => r.id), [cEnded])
    eq((await list({ limit: 3, offset: 99 })).rules.length, 0)
    const everyone = [...page1.rules, ...page2.rules, ...(await list({ limit: 3, offset: 6 })).rules].map((r) => r.id)
    eq(new Set(everyone).size, 7, "no row twice or missed across pages")
  })

  test("a tie on the start day goes to the newer rule first, then by id", async () => {
    const older = await rule(lecD, {}, "percent", "1", "2030-01-01", "2030-02-01", "2027-01-01")
    const newer = await rule(lecD, { s: sci }, "percent", "2", "2030-01-01", "2030-02-01", "2027-02-01")
    eq((await ids({ lecturerId: lecD })).slice(0, 2), [newer, older])
    await q(`DELETE FROM commission_rule WHERE id = ANY($1::uuid[])`, [[older, newer]])
  })

  test("the limit is held between 1 and 200 and a negative offset is zero", async () => {
    eq((await svc.list({ actor: root, limit: 0 })).rules.length, 1)
    eq((await svc.list({ actor: root, offset: -5, limit: 2 })).rules.length, 2)
    eq((await svc.list({ actor: root, limit: 100000 })).rules.length, 7)
  })
})

describe("a page is never larger than 200", () => {
  test("a larger limit is held to 200 and the total still counts every match", async () => {
    const lecE = await id(`INSERT INTO lecturer (full_name) VALUES ('Many Rules Teacher')`)
    await q(
      `INSERT INTO commission_rule (lecturer_id, calc_type, commission_rate, effective_from, effective_to)
       SELECT $1, 'percent', 10, (DATE '2000-01-01' + (i * 31)), (DATE '2000-01-01' + (i * 31) + 30) FROM generate_series(0, 204) AS i`,
      [lecE]
    )
    const page = await svc.list({ actor: root, lecturerId: lecE, limit: 100000 })
    eq([page.rules.length, page.total], [200, 205])
    await q(`DELETE FROM commission_rule WHERE lecturer_id = $1`, [lecE])
  })
})

describe("the cards", () => {
  test("count rules by calculation type and lecturers with no active rule", async () => {
    const c = await svc.summary({ actor: root })
    eq([c.total, c.percent, c.fixed, c.enabled], [7, 6, 1, true])
    // B (only a future rule) and D (none) teach a live class with nothing active. A has rules, C teaches only an archived class.
    eq(c.lecturersWithoutRule, 2)
  })

  test("say the module is off when its switch is off or missing", async () => {
    try {
      await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"commissions": false}'::jsonb`)
      eq((await svc.summary({ actor: root })).enabled, false)
      await q(`UPDATE organization SET enabled_modules = enabled_modules - 'commissions'`)
      eq((await svc.summary({ actor: root })).enabled, false)
    } finally {
      await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"commissions": true}'::jsonb`)
    }
    eq((await svc.summary({ actor: root })).enabled, true)
  })

  test("are not narrowed by anything the list is asked", async () => {
    await list({ lecturerId: lecA, status: "ended" })
    eq((await svc.summary({ actor: root })).total, 7)
  })

  test("a lecturer with only an ended rule counts once she teaches a live class", async () => {
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`, [c1, lecC])
    eq((await svc.summary({ actor: root })).lecturersWithoutRule, 3, "C now teaches a live class and her rule ended yesterday")
    await q(`DELETE FROM course_lecturer WHERE course_id = $1 AND lecturer_id = $2`, [c1, lecC])
    eq((await svc.summary({ actor: root })).lecturersWithoutRule, 2)
  })
})

describe("permission", () => {
  test("list and cards need commissions.manage as an all-branches role", async () => {
    await fails("forbidden", () => svc.list({ actor: branchEditor }))
    await fails("forbidden", () => svc.summary({ actor: branchEditor }))
    const nobody = await newUser()
    await fails("forbidden", () => svc.list({ actor: nobody }))
    await fails("forbidden", () => svc.summary({ actor: nobody }))
  })
})
