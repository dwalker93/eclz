/**
 * Timetable: scope and permission, adding and changing weekly slots, the clash rules (same course, room, teacher), intake rules, deleting, the
 * read-only session lists, and the audit rows (J3).
 */
import { afterAll, describe, test } from "bun:test"
import {
  createAccessControlService,
  createBranchService,
  createScheduleSlotService,
  createSubjectService,
  ServiceError,
} from "../src"
import { eq, fails } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

const clock = new Date("2027-03-10T06:00:00Z")
await q(`UPDATE organization SET timezone = 'UTC'`)
const acl = createAccessControlService(db)
const slots = createScheduleSlotService(db, { now: () => clock })
const branches = createBranchService(db)
const subjects = createSubjectService(db)
const newUser = () =>
  id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [
    `t${Math.random().toString(36).slice(2)}@example.com`,
  ])
const root = await newUser()
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root })
await q(
  `INSERT INTO role (name, description) VALUES ('course_manager', 'custom')`
)
await q(
  `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'course_manager' AND p.code = 'courses.manage'`
)
const bA = (await branches.create({ actor: root, name: "Slot A" })).id
const bB = (await branches.create({ actor: root, name: "Slot B" })).id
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
const subj = await subjects.create({
  actor: root,
  name: "Slot subject",
  code: "ss",
})
const grades = (await q(
  `SELECT id, name FROM grade_level ORDER BY ordinal LIMIT 2`
)) as { id: string; name: string }[]
const audits = async (action: string, entityId?: string) =>
  Number(
    (
      await q(
        `SELECT count(*)::int AS c FROM audit_log WHERE action = $1 AND ($2::text IS NULL OR entity_id::text = $2)`,
        [action, entityId ?? null]
      )
    )[0]!.c
  )

const mk = (
  branchId: string,
  o: { status?: string; kind?: string; mode?: string; grade?: string } = {}
) =>
  id(
    `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      subj.id,
      branchId,
      `C${Math.random().toString(36).slice(2)}`,
      o.kind ?? "class",
      o.mode ?? "scheduled",
      o.status ?? "active",
      (o.mode ?? "scheduled") === "scheduled",
    ]
  ).then(async (cid) => {
    if (o.grade)
      await q(
        `INSERT INTO course_grade_level (course_id, grade_level_id) VALUES ($1, $2)`,
        [cid, o.grade]
      )
    return cid
  })
const mkIntake = (courseId: string) =>
  id(
    `INSERT INTO intake (course_id, name, starts_on) VALUES ($1, $2, '2027-04-01')`,
    [courseId, `I${Math.random().toString(36).slice(2)}`]
  )
const teacher = async (name: string, ...branchIds: string[]) => {
  const l = await id(`INSERT INTO lecturer (full_name) VALUES ($1)`, [name])
  for (const b of branchIds)
    await q(
      `INSERT INTO lecturer_branch (lecturer_id, branch_id) VALUES ($1, $2)`,
      [l, b]
    )
  return l
}
const teach = (courseId: string, lecturerId: string) =>
  q(
    `INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1, $2, true, 100)`,
    [courseId, lecturerId]
  )
const add = (courseId: string, o: Record<string, unknown> = {}) =>
  slots.create({
    actor: root,
    courseId,
    weekday: 1,
    startsAt: "09:00",
    endsAt: "10:30",
    room: "R1",
    ...o,
  } as Parameters<typeof slots.create>[0])
const count = async (courseId: string) =>
  Number(
    (
      await q(
        `SELECT count(*)::int AS c FROM schedule_slot WHERE course_id = $1`,
        [courseId]
      )
    )[0]!.c
  )

describe("scope and permission", () => {
  test("any staff member reads their branches; changing needs courses.manage in the branch", async () => {
    const c = await mk(bA, { grade: grades[0]!.id })
    const s = await add(c)
    eq(s.course.id, c)
    eq(s.branch.id, bA)
    eq(s.startsAt, "09:00")
    eq(
      s.course.grades.map((g) => g.id),
      [grades[0]!.id]
    )
    eq(
      (await slots.list({ actor: counselorA })).some((x) => x.id === s.id),
      true
    )
    const cB = await mk(bB)
    const other = await add(cB, { room: "Hall" })
    eq(
      (await slots.list({ actor: counselorA })).some((x) => x.id === other.id),
      false
    )
    eq(
      (await slots.list({ actor: managerA })).some((x) => x.id === other.id),
      false
    )
    eq(
      (await slots.list({ actor: root })).some((x) => x.id === other.id),
      true
    )
    await fails("forbidden", () =>
      slots.create({
        actor: counselorA,
        courseId: c,
        weekday: 2,
        startsAt: "09:00",
        endsAt: "10:00",
      })
    )
    await fails("forbidden", () =>
      slots.update({ actor: counselorA, slotId: s.id, room: "X" })
    )
    await fails("forbidden", () =>
      slots.remove({ actor: counselorA, slotId: s.id })
    )
    await fails("forbidden", () =>
      slots.create({
        actor: managerA,
        courseId: cB,
        weekday: 2,
        startsAt: "09:00",
        endsAt: "10:00",
      })
    )
    await fails("forbidden", () =>
      slots.remove({ actor: managerA, slotId: other.id })
    )
    await slots.create({
      actor: managerA,
      courseId: c,
      weekday: 2,
      startsAt: "09:00",
      endsAt: "10:00",
    })
    await fails("forbidden", async () => slots.list({ actor: await newUser() }))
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
    const a = await add(await mk(bA), { room: "M1" })
    const b = await add(await mk(bB), { room: "M2" })
    const seen = (await slots.list({ actor: mixed })).map((r) => r.id)
    eq([seen.includes(a.id), seen.includes(b.id)], [true, false])
  })
})

describe("adding and changing", () => {
  test("input is validated and tidied", async () => {
    const c = await mk(bA)
    await fails("invalid_input", () => add(c, { weekday: 0 }))
    await fails("invalid_input", () => add(c, { weekday: 8 }))
    await fails("invalid_input", () => add(c, { weekday: 1.5 }))
    await fails("invalid_input", () => add(c, { startsAt: "9:00" }))
    await fails("invalid_input", () => add(c, { startsAt: "09:60" }))
    await fails("invalid_input", () => add(c, { endsAt: "09:00" }))
    await fails("invalid_input", () => add(c, { endsAt: "08:00" }))
    await fails("invalid_input", () => add(c, { room: "x".repeat(61) }))
    await fails("invalid_input", () => add("nope"))
    await fails("invalid_input", () => add(c, { intakeId: "nope" }))
    eq(await count(c), 0)
    const s = await add(c, { room: "  Lab   2 " })
    eq(s.room, "Lab 2")
    const blank = await add(c, { weekday: 3, room: "   " })
    eq(blank.room, null)
    eq(await audits("schedule_slot.create", s.id), 1)
  })

  test("a course may have several slots, none overlapping", async () => {
    const c = await mk(bA)
    await add(c, { weekday: 1, room: null })
    await add(c, { weekday: 4, room: null })
    await fails("slot_clash", () =>
      add(c, { weekday: 1, startsAt: "10:00", endsAt: "11:00", room: null })
    )
    await fails("slot_clash", () =>
      add(c, { weekday: 1, startsAt: "08:00", endsAt: "09:01", room: null })
    )
    await fails("slot_clash", () =>
      add(c, { weekday: 1, startsAt: "09:15", endsAt: "09:45", room: null })
    )
    await fails("slot_clash", () =>
      add(c, { weekday: 1, startsAt: "08:00", endsAt: "12:00", room: null })
    )
    await add(c, { weekday: 1, startsAt: "10:30", endsAt: "11:30", room: null })
    await add(c, { weekday: 1, startsAt: "08:00", endsAt: "09:00", room: null })
    eq(await count(c), 4)
  })

  test("only a draft or active scheduled course can change its schedule", async () => {
    await fails("invalid_input", async () =>
      add(await mk(bA, { status: "archived" }))
    )
    await fails("invalid_input", async () =>
      add(await mk(bA, { mode: "self_paced", kind: "program" }))
    )
    await add(await mk(bA, { status: "draft" }), { room: null })
    const c = await mk(bA)
    const s = await add(c, { room: null })
    await q(`UPDATE course SET status = 'archived' WHERE id = $1`, [c])
    await fails("invalid_input", () =>
      slots.update({ actor: root, slotId: s.id, room: "Z" })
    )
    await slots.remove({ actor: root, slotId: s.id })
    eq(await count(c), 0)
  })

  test("intakes: a class has none; a program's slot may name an intake of that program", async () => {
    const cls = await mk(bA)
    const prog = await mk(bA, { kind: "program" })
    const other = await mk(bA, { kind: "program" })
    const i = await mkIntake(prog)
    const foreign = await mkIntake(other)
    await fails("invalid_input", () => add(cls, { intakeId: i }))
    const ownIntake = await mkIntake(cls) // even an intake of the class itself is refused: a class has none (C2)
    await fails("invalid_input", () => add(cls, { intakeId: ownIntake }))
    await fails("invalid_input", () => add(prog, { intakeId: foreign }))
    const s = await add(prog, { intakeId: i, room: null })
    eq(s.intake?.id, i)
    const plain = await add(prog, { weekday: 2, room: null })
    eq(plain.intake, null)
    await fails("invalid_input", () =>
      slots.update({ actor: root, slotId: plain.id, intakeId: foreign })
    )
    const moved = await slots.update({
      actor: root,
      slotId: plain.id,
      intakeId: i,
    })
    eq(moved.intake?.id, i)
    const cleared = await slots.update({
      actor: root,
      slotId: moved.id,
      intakeId: null,
    })
    eq(cleared.intake, null)
  })

  test("update changes only what is sent, checks the result, and writes one audit row", async () => {
    const c = await mk(bA)
    const s = await add(c, { room: "U1" })
    const a = await slots.update({ actor: root, slotId: s.id, weekday: 5 })
    eq([a.weekday, a.startsAt, a.endsAt, a.room], [5, "09:00", "10:30", "U1"])
    eq(await audits("schedule_slot.update", s.id), 1)
    await fails("invalid_input", () =>
      slots.update({ actor: root, slotId: s.id, startsAt: "11:00" })
    )
    const b = await slots.update({
      actor: root,
      slotId: s.id,
      startsAt: "08:00",
      endsAt: "09:00",
    })
    eq([b.startsAt, b.endsAt], ["08:00", "09:00"])
    const cleared = await slots.update({
      actor: root,
      slotId: s.id,
      room: null,
    })
    eq(cleared.room, null)
    eq(await audits("schedule_slot.update", s.id), 3)
    // nothing changed: no audit row
    await slots.update({ actor: root, slotId: s.id, weekday: 5 })
    eq(await audits("schedule_slot.update", s.id), 3)
    await fails("not_found", () =>
      slots.update({
        actor: root,
        slotId: "00000000-0000-4000-8000-000000000000",
        room: "x",
      })
    )
    // a slot never clashes with itself
    await slots.update({ actor: root, slotId: s.id, startsAt: "08:30" })
  })

  test("an update that would clash is refused and changes nothing", async () => {
    const c = await mk(bA)
    await add(c, { weekday: 2, startsAt: "09:00", endsAt: "10:00", room: null })
    const s = await add(c, {
      weekday: 3,
      startsAt: "09:00",
      endsAt: "10:00",
      room: null,
    })
    await fails("slot_clash", () =>
      slots.update({
        actor: root,
        slotId: s.id,
        weekday: 2,
        startsAt: "09:30",
        endsAt: "10:30",
      })
    )
    eq(
      (await slots.list({ actor: root })).find((x) => x.id === s.id)!.weekday,
      3
    )
  })
})

describe("clashes", () => {
  test("a room is taken by another course in the same branch, ignoring case and spacing", async () => {
    const a = await mk(bA)
    const b = await mk(bA)
    await add(a, {
      weekday: 1,
      startsAt: "14:00",
      endsAt: "15:00",
      room: "Hall One",
    })
    await fails("slot_clash", () =>
      add(b, {
        weekday: 1,
        startsAt: "14:30",
        endsAt: "15:30",
        room: "hall  one",
      })
    )
    await fails("slot_clash", () =>
      add(b, {
        weekday: 1,
        startsAt: "13:00",
        endsAt: "14:01",
        room: "HALL ONE",
      })
    )
    await add(b, {
      weekday: 1,
      startsAt: "15:00",
      endsAt: "16:00",
      room: "Hall One",
    })
    await add(b, {
      weekday: 2,
      startsAt: "14:30",
      endsAt: "15:30",
      room: "Hall One",
    })
    await add(b, {
      weekday: 3,
      startsAt: "14:30",
      endsAt: "15:30",
      room: "Hall Two",
    })
    await add(b, { weekday: 4, startsAt: "14:30", endsAt: "15:30", room: null })
  })

  test("the same room name in another branch, or in an archived course, is free", async () => {
    const a = await mk(bA)
    await add(a, {
      weekday: 5,
      startsAt: "09:00",
      endsAt: "10:00",
      room: "Shared",
    })
    await add(await mk(bB), {
      weekday: 5,
      startsAt: "09:00",
      endsAt: "10:00",
      room: "Shared",
    })
    const old = await mk(bA)
    await add(old, {
      weekday: 6,
      startsAt: "09:00",
      endsAt: "10:00",
      room: "Old room",
    })
    await q(`UPDATE course SET status = 'archived' WHERE id = $1`, [old])
    await add(await mk(bA), {
      weekday: 6,
      startsAt: "09:00",
      endsAt: "10:00",
      room: "Old room",
    })
  })

  test("a room clash is also checked when a slot is edited", async () => {
    const a = await mk(bA)
    const b = await mk(bA)
    await add(a, {
      weekday: 7,
      startsAt: "09:00",
      endsAt: "10:00",
      room: "Edit room",
    })
    const s = await add(b, {
      weekday: 7,
      startsAt: "09:00",
      endsAt: "10:00",
      room: "Other room",
    })
    await fails("slot_clash", () =>
      slots.update({ actor: root, slotId: s.id, room: "Edit room" })
    )
    await slots.update({
      actor: root,
      slotId: s.id,
      room: "Edit room",
      startsAt: "10:00",
      endsAt: "11:00",
    })
  })

  test("a teacher cannot be in two classes at once, in any branch; others can", async () => {
    const t = await teacher("Mr Clash", bA, bB)
    const other = await teacher("Ms Free", bA)
    const a = await mk(bA)
    const b = await mk(bB)
    const c = await mk(bA)
    await teach(a, t)
    await teach(b, t)
    await teach(c, other)
    await add(a, { weekday: 2, startsAt: "16:00", endsAt: "17:00", room: null })
    await fails("slot_clash", () =>
      add(b, { weekday: 2, startsAt: "16:30", endsAt: "17:30", room: null })
    )
    await add(c, { weekday: 2, startsAt: "16:30", endsAt: "17:30", room: null })
    await add(b, { weekday: 2, startsAt: "17:00", endsAt: "18:00", room: null })
    await add(b, { weekday: 3, startsAt: "16:00", endsAt: "17:00", room: null })
  })

  test("a co-teacher counts, a class without a teacher has no teacher check, archived classes are ignored", async () => {
    const t1 = await teacher("Co One", bA)
    const t2 = await teacher("Co Two", bA)
    const a = await mk(bA)
    const b = await mk(bA)
    await teach(a, t1)
    await q(
      `INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1, $2, true, 50), ($1, $3, false, 50)`,
      [b, t2, t1]
    )
    await add(a, { weekday: 4, startsAt: "09:00", endsAt: "10:00", room: null })
    await fails("slot_clash", () =>
      add(b, { weekday: 4, startsAt: "09:30", endsAt: "10:30", room: null })
    )
    const plain = await mk(bA)
    await add(plain, {
      weekday: 4,
      startsAt: "09:00",
      endsAt: "10:00",
      room: null,
    })
    const old = await mk(bA)
    await teach(old, t2)
    await add(old, {
      weekday: 5,
      startsAt: "09:00",
      endsAt: "10:00",
      room: null,
    })
    await q(`UPDATE course SET status = 'archived' WHERE id = $1`, [old])
    const fresh = await mk(bA)
    await teach(fresh, t2)
    await add(fresh, {
      weekday: 5,
      startsAt: "09:00",
      endsAt: "10:00",
      room: null,
    })
  })

  test("the teacher check also runs on edit, and the message names the teacher and class", async () => {
    const t = await teacher("Mr Edit", bA)
    const a = await mk(bA)
    const b = await mk(bA)
    await teach(a, t)
    await teach(b, t)
    await add(a, { weekday: 6, startsAt: "10:00", endsAt: "11:00", room: null })
    const s = await add(b, {
      weekday: 6,
      startsAt: "11:00",
      endsAt: "12:00",
      room: null,
    })
    try {
      await slots.update({ actor: root, slotId: s.id, startsAt: "10:30" })
      throw new Error("expected a clash")
    } catch (e) {
      eq((e as { code: string }).code, "slot_clash")
      eq(String((e as Error).message).includes("Mr Edit"), true)
    }
  })
})

describe("deleting and sessions", () => {
  test("deleting removes the slot and leaves dated sessions alone", async () => {
    const c = await mk(bA)
    const s = await add(c, { room: null })
    const sid = await id(
      `INSERT INTO class_session (course_id, session_date, starts_at, ends_at) VALUES ($1, '2027-03-15', '09:00', '10:30')`,
      [c]
    )
    eq((await slots.remove({ actor: root, slotId: s.id })).id, s.id)
    eq(await count(c), 0)
    eq(
      Number(
        (
          await q(
            `SELECT count(*)::int AS c FROM class_session WHERE id = $1`,
            [sid]
          )
        )[0]!.c
      ),
      1
    )
    eq(await audits("schedule_slot.delete", s.id), 1)
    await fails("not_found", () => slots.remove({ actor: root, slotId: s.id }))
  })

  test("sessions: upcoming from today soonest first, past before today latest first, scoped, read only", async () => {
    const a = await mk(bA)
    const b = await mk(bB)
    const ins = (course: string, date: string, status = "scheduled") =>
      id(
        `INSERT INTO class_session (course_id, session_date, starts_at, ends_at, status) VALUES ($1, $2, '09:00', '10:00', $3)`,
        [course, date, status]
      )
    const past1 = await ins(a, "2027-03-01")
    const past2 = await ins(a, "2027-03-09")
    const today = await ins(a, "2027-03-10")
    const later = await ins(a, "2027-03-20", "cancelled")
    const soon = await ins(a, "2027-03-11")
    const elsewhere = await ins(b, "2027-03-12")
    const up = await slots.sessions({ actor: counselorA, scope: "upcoming" })
    eq(
      up
        .filter((x) => [today, soon, later, elsewhere].includes(x.id))
        .map((x) => x.id),
      [today, soon, later]
    )
    eq(up.find((x) => x.id === later)!.status, "cancelled")
    eq(up[0]!.startsAt.length, 5)
    const past = await slots.sessions({ actor: counselorA, scope: "past" })
    eq(
      past.filter((x) => [past1, past2].includes(x.id)).map((x) => x.id),
      [past2, past1]
    )
    eq(
      past.some((x) => x.id === today),
      false
    )
    eq(
      (await slots.sessions({ actor: root, scope: "upcoming" })).some(
        (x) => x.id === elsewhere
      ),
      true
    )
    await fails("invalid_input", () =>
      slots.sessions({ actor: root, scope: "all" as never })
    )
    await fails("forbidden", async () =>
      slots.sessions({ actor: await newUser(), scope: "past" })
    )
  })

  test("paging keeps sessions apart that start seconds or fractions of a second apart", async () => {
    const times = ["09:00:00", "09:00:20", "09:00:20.5", "09:00:40"]
    const seed = async (date: string, status: string) => {
      const course = await mk(bA)
      const out: string[] = []
      // Inserted out of order, so the page order comes from the query, not the insert.
      for (const t of [times[2]!, times[0]!, times[3]!, times[1]!])
        out.push(
          await id(
            `INSERT INTO class_session (course_id, session_date, starts_at, ends_at, status) VALUES ($1, $2, $3, '10:00', $4)`,
            [course, date, t, status]
          )
        )
      return out
    }
    const upIds = await seed("2027-05-01", "scheduled")
    const up = (
      await slots.sessions({ actor: root, scope: "upcoming" })
    ).filter((x) => upIds.includes(x.id))
    eq(
      up.map((x) => x.startsAtExact),
      times
    )
    for (let k = 0; k < up.length; k++) {
      const m = up[k]!
      const rest = (
        await slots.sessions({
          actor: root,
          scope: "upcoming",
          after: {
            sessionDate: m.sessionDate,
            startsAt: m.startsAtExact,
            id: m.id,
            asOf: m.asOf,
          },
        })
      ).filter((x) => upIds.includes(x.id))
      eq(
        rest.map((x) => x.id),
        up.slice(k + 1).map((x) => x.id),
        `upcoming after ${m.startsAtExact}`
      )
    }
    const pastIds = await seed("2026-11-10", "held")
    const past = (await slots.sessions({ actor: root, scope: "past" })).filter(
      (x) => pastIds.includes(x.id)
    )
    eq(
      past.map((x) => x.startsAtExact),
      [...times].reverse()
    )
    for (let k = 0; k < past.length; k++) {
      const m = past[k]!
      const rest = (
        await slots.sessions({
          actor: root,
          scope: "past",
          after: {
            sessionDate: m.sessionDate,
            startsAt: m.startsAtExact,
            id: m.id,
            asOf: m.asOf,
          },
        })
      ).filter((x) => pastIds.includes(x.id))
      eq(
        rest.map((x) => x.id),
        past.slice(k + 1).map((x) => x.id),
        `past after ${m.startsAtExact}`
      )
    }
  })

  test("sessions come in pages: the next page continues after the last row, in the same order", async () => {
    const a = await mk(bA)
    const ids: string[] = []
    for (const d of ["2027-04-01", "2027-04-02", "2027-04-02", "2027-04-03"]) {
      ids.push(
        await id(
          `INSERT INTO class_session (course_id, session_date, starts_at, ends_at, status) VALUES ($1, $2, '09:00', '10:00', 'scheduled')`,
          [a, d]
        )
      )
    }
    const all = (
      await slots.sessions({ actor: root, scope: "upcoming" })
    ).filter((x) => ids.includes(x.id))
    eq(all.length, 4)
    const first = all[1]!
    const rest = await slots.sessions({
      actor: root,
      scope: "upcoming",
      after: {
        sessionDate: first.sessionDate,
        startsAt: first.startsAtExact,
        id: first.id,
        asOf: first.asOf,
      },
    })
    eq(
      rest.filter((x) => ids.includes(x.id)).map((x) => x.id),
      all.slice(2).map((x) => x.id)
    )
    eq(
      rest.some((x) => x.id === first.id),
      false
    )
    // Past sessions, newest first. Several are seeded, so the continuation has rows to return and a reversed or empty page would show.
    const old = await mk(bA)
    const olds: string[] = []
    for (const d of ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"]) {
      olds.push(
        await id(
          `INSERT INTO class_session (course_id, session_date, starts_at, ends_at, status) VALUES ($1, $2, '09:00', '10:00', 'held')`,
          [old, d]
        )
      )
    }
    const past = (await slots.sessions({ actor: root, scope: "past" })).filter(
      (x) => olds.includes(x.id)
    )
    eq(
      past.map((x) => x.sessionDate),
      ["2026-11-04", "2026-11-03", "2026-11-02", "2026-11-01"]
    )
    const nextPast = await slots.sessions({
      actor: root,
      scope: "past",
      after: {
        sessionDate: past[1]!.sessionDate,
        startsAt: past[1]!.startsAtExact,
        id: past[1]!.id,
        asOf: past[1]!.asOf,
      },
    })
    eq(
      nextPast.filter((x) => olds.includes(x.id)).map((x) => x.id),
      [past[2]!.id, past[3]!.id]
    )
    // The marker carries the day the first page was cut at. A later page splits past from upcoming at that day, not at whatever day it is by then:
    // cut at 2026-11-02, the sessions of 2026-11-03 and 2026-11-04 are still upcoming, so the "upcoming" page after the marker has them.
    const held = await slots.sessions({
      actor: root,
      scope: "upcoming",
      after: {
        sessionDate: "2026-11-02",
        startsAt: "09:00:00",
        id: past[2]!.id,
        asOf: "2026-11-02",
      },
    })
    eq(
      held.filter((x) => olds.includes(x.id)).map((x) => x.sessionDate),
      ["2026-11-03", "2026-11-04"]
    )
    // The marker keeps the day of the first page, and its time is the stored one (seconds included).
    eq(past[0]!.startsAtExact, "09:00:00")
    await fails("invalid_input", () =>
      slots.sessions({
        actor: root,
        scope: "past",
        after: { sessionDate: "2026-11-02", startsAt: "9am", id: past[1]!.id },
      })
    )
    await fails("invalid_input", () =>
      slots.sessions({
        actor: root,
        scope: "past",
        after: {
          sessionDate: "2026-11-02",
          startsAt: "09:00:00",
          id: past[1]!.id,
          asOf: "soon",
        },
      })
    )
    await fails("invalid_input", () =>
      slots.sessions({
        actor: root,
        scope: "upcoming",
        after: { sessionDate: "nope", startsAt: "09:00", id: first.id },
      })
    )
  })

  test("a teacher clash with a class the manager cannot read is refused without naming it", async () => {
    const t = await teacher("Shared Teacher", bA, bB)
    const mine = await mk(bA)
    const theirs = await mk(bB)
    await teach(mine, t)
    await teach(theirs, t)
    await q(`UPDATE course SET name = 'Hidden Secret Class' WHERE id = $1`, [
      theirs,
    ])
    await add(theirs, {
      weekday: 4,
      startsAt: "14:00",
      endsAt: "15:00",
      room: null,
    })
    const err = await slots
      .create({
        actor: managerA,
        courseId: mine,
        weekday: 4,
        startsAt: "14:30",
        endsAt: "15:30",
        room: null,
      })
      .then(
        () => null,
        (e: unknown) => e as ServiceError
      )
    eq(err instanceof ServiceError && err.code, "slot_clash")
    eq(
      /Shared Teacher/.test(err!.message) &&
        !/14:00|15:00/.test(err!.message) &&
        !/Hidden Secret Class/.test(err!.message),
      true,
      err!.message
    )
  })

  test("an edit that leaves the day, times and room as they were is not judged again, so grades that were set up to share them stay editable", async () => {
    const a = await mk(bA)
    const b = await mk(bA)
    await q(
      `INSERT INTO schedule_slot (course_id, weekday, starts_at, ends_at, room) VALUES ($1, 6, '10:00', '11:00', 'Hall One')`,
      [a]
    )
    const [{ id: sb }] = (await q(
      `INSERT INTO schedule_slot (course_id, weekday, starts_at, ends_at, room) VALUES ($1, 6, '10:00', '11:00', 'Hall  One') RETURNING id`,
      [b]
    )) as [{ id: string }]
    // Only the spelling of the room changes: same day, times and room as far as a clash is concerned.
    const r = await slots.update({ actor: root, slotId: sb, room: "Hall One" })
    eq(r.room, "Hall One")
    // A real change of time into the sibling's time is still a clash.
    await fails("slot_clash", () =>
      slots.update({
        actor: root,
        slotId: sb,
        startsAt: "10:30",
        endsAt: "11:30",
      })
    )
  })

  test("a room stored with doubled spaces still clashes", async () => {
    const a = await mk(bA)
    const b = await mk(bA)
    await q(
      `INSERT INTO schedule_slot (course_id, weekday, starts_at, ends_at, room) VALUES ($1, 5, '10:00', '11:00', 'Hall   One')`,
      [a]
    )
    await fails("slot_clash", () =>
      add(b, {
        weekday: 5,
        startsAt: "10:30",
        endsAt: "11:30",
        room: "hall one",
      })
    )
  })
})
