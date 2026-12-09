/**
 * C5 on a real PostgreSQL server: capacity is counted under the course row lock, so a rush for the last seat gives exactly one winner.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/enrolment-seats.pg.test.ts
 * Without the lock, every transaction counts the seats before any of them commits and all of them get in.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createEnrollmentService, ServiceError } from "../src"
import { createPgScenario, pgUrl } from "./pg-fixture"

type Scenario = Awaited<ReturnType<typeof createPgScenario>>

describe.skipIf(!pgUrl)("enrolment seats (real PostgreSQL)", () => {
  let s: Scenario
  let enrol: ReturnType<typeof createEnrollmentService>
  let grade = ""
  let subject = ""
  let branch = ""
  let n = 0

  beforeAll(async () => {
    s = await createPgScenario("seats")
    enrol = createEnrollmentService(s.db)
    grade = String(
      (
        await s.q(
          `SELECT id FROM grade_level ORDER BY ordinal OFFSET 5 LIMIT 1`
        )
      )[0]!.id
    )
    branch = String((await s.q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
    subject = await s.id(`INSERT INTO subject (name) VALUES ('Science')`)
  })
  afterAll(async () => {
    await s?.close()
  })

  const student = async () => {
    const sid = await s.id(
      `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1, $2, '2014-05-01')`,
      [`P${++n}`, `Student ${n}`]
    )
    await s.q(
      `INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1, $2, '2020-01-01')`,
      [sid, grade]
    )
    return sid
  }
  const course = (o: { kind?: string; mode?: string; capacity?: number }) =>
    s.id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, capacity, status, attendance_enabled) VALUES ($1,$2,$3,$4,$5,$6,'active',true)`,
      [
        subject,
        branch,
        `Course ${++n}`,
        o.kind ?? "class",
        o.mode ?? "scheduled",
        o.capacity ?? null,
      ]
    )
  const race = async (jobs: Promise<unknown>[]) => {
    const r = await Promise.allSettled(jobs)
    const won = r.filter((x) => x.status === "fulfilled").length
    const codes = r.flatMap((x) =>
      x.status === "rejected" ? [(x.reason as ServiceError).code] : []
    )
    return { won, codes }
  }

  test("six students racing for the last two seats of a class: two get in, four are told it is full", async () => {
    for (let round = 0; round < 3; round++) {
      const c = await course({ capacity: 2 })
      const ids = await Promise.all([1, 2, 3, 4, 5, 6].map(student))
      const { won, codes } = await race(
        ids.map((studentId) => enrol.enrollStudent({ studentId, courseId: c }))
      )
      expect(won).toBe(2)
      expect(codes).toEqual(Array(4).fill("capacity_full"))
      const [{ n: seats }] = (await s.q(
        `SELECT count(*)::int AS n FROM enrollment WHERE course_id = $1 AND status = 'active'`,
        [c]
      )) as [{ n: number }]
      expect(seats).toBe(2)
    }
  })

  test("an intake's own capacity holds under a rush as well", async () => {
    const c = await course({ kind: "program", mode: "scheduled" })
    const intake = await s.id(
      `INSERT INTO intake (course_id, name, starts_on, capacity) VALUES ($1, 'Batch', '2027-04-01', 2)`,
      [c]
    )
    const ids = await Promise.all([1, 2, 3, 4, 5].map(student))
    const { won, codes } = await race(
      ids.map((studentId) =>
        enrol.enrollStudent({ studentId, courseId: c, intakeId: intake })
      )
    )
    expect(won).toBe(2)
    expect(codes).toEqual(Array(3).fill("capacity_full"))
  })

  test("the same student submitted several times at once is enrolled once", async () => {
    const c = await course({})
    const studentId = await student()
    const { won, codes } = await race(
      [1, 2, 3, 4].map(() => enrol.enrollStudent({ studentId, courseId: c }))
    )
    expect(won).toBe(1)
    expect(codes).toEqual(Array(3).fill("duplicate_enrollment"))
  })
})
