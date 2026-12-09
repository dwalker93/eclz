/**
 * Slot clashes on a real PostgreSQL server: two writers that share a room or a teacher but hold different course rows are serialized by the
 * slot-resource advisory locks, so only one of them gets the time.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/slot-clash.pg.test.ts
 * Without the locks, both transactions check an empty timetable, both pass and both insert.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createScheduleSlotService, ServiceError } from "../src"
import { createPgScenario, pgUrl } from "./pg-fixture"

type Scenario = Awaited<ReturnType<typeof createPgScenario>>

describe.skipIf(!pgUrl)("slot clashes (real PostgreSQL)", () => {
  let s: Scenario
  let slots: ReturnType<typeof createScheduleSlotService>
  let subject = ""
  let branch = ""
  let n = 0

  beforeAll(async () => {
    s = await createPgScenario("slots")
    slots = createScheduleSlotService(s.db)
    branch = String((await s.q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
    subject = await s.id(`INSERT INTO subject (name) VALUES ('Science')`)
  })
  afterAll(async () => {
    await s?.close()
  })

  const course = (lecturerId?: string) =>
    s
      .id(
        `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled','active',true)`,
        [subject, branch, `Course ${++n}`]
      )
      .then(async (c) => {
        if (lecturerId)
          await s.q(
            `INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1, $2, true, 100)`,
            [c, lecturerId]
          )
        return c
      })
  const teacher = async () => {
    const l = await s.id(`INSERT INTO lecturer (full_name) VALUES ($1)`, [
      `Teacher ${++n}`,
    ])
    await s.q(
      `INSERT INTO lecturer_branch (lecturer_id, branch_id) VALUES ($1, $2)`,
      [l, branch]
    )
    return l
  }
  const add = (
    courseId: string,
    o: {
      weekday: number
      room: string | null
      startsAt?: string
      endsAt?: string
    }
  ) =>
    slots.create({
      actor: s.root,
      courseId,
      startsAt: "09:00",
      endsAt: "10:30",
      ...o,
    })
  const outcome = async (jobs: Promise<unknown>[]) => {
    const r = await Promise.allSettled(jobs)
    return {
      won: r.filter((x) => x.status === "fulfilled").length,
      codes: r.flatMap((x) =>
        x.status === "rejected" ? [(x.reason as ServiceError).code] : []
      ),
    }
  }

  test("different classes asking for the same room at the same time: one gets it", async () => {
    for (let weekday = 1; weekday <= 5; weekday++) {
      const cs = await Promise.all([course(), course(), course(), course()])
      const { won, codes } = await outcome(
        cs.map((c) => add(c, { weekday, room: "Hall A" }))
      )
      expect(won).toBe(1)
      expect(codes).toEqual(Array(3).fill("slot_clash"))
    }
  })

  test("one teacher given overlapping times in different rooms by different classes: one gets the time", async () => {
    const t = await teacher()
    for (let weekday = 1; weekday <= 5; weekday++) {
      const cs = await Promise.all([course(t), course(t), course(t)])
      const { won, codes } = await outcome(
        cs.map((c, i) => add(c, { weekday, room: `Room ${weekday}-${i}` }))
      )
      expect(won).toBe(1)
      expect(codes).toEqual(Array(2).fill("slot_clash"))
    }
  })

  test("a slot moved into a time while another class books it: only one of them holds it", async () => {
    for (let round = 0; round < 4; round++) {
      const t = await teacher()
      const a = await course(t)
      const b = await course(t)
      const weekday = 1 + round
      const mine = await add(a, {
        weekday: 6,
        room: `Own ${round}`,
        startsAt: "15:00",
        endsAt: "16:00",
      })
      const { won, codes } = await outcome([
        slots.update({
          actor: s.root,
          slotId: mine.id,
          weekday,
          startsAt: "09:00",
          endsAt: "10:30",
        }),
        add(b, { weekday, room: `Other ${round}` }),
      ])
      expect(won).toBe(1)
      expect(codes).toEqual(["slot_clash"])
    }
  })

  test("classes with different rooms and teachers do not hold each other up", async () => {
    const cs = await Promise.all([course(), course(), course()])
    const { won } = await outcome(
      cs.map((c, i) => add(c, { weekday: 1, room: `Free ${i}` }))
    )
    expect(won).toBe(3)
  })
})
