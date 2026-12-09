/**
 * Concurrent grade changes of one student on a real PostgreSQL server. `setGrade` runs under the student row lock, so changes arrive one at a time:
 * each sees the grade the previous one left, and the student ends with one open grade and one audit row per change that succeeded.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/student-grade.pg.test.ts
 * Without the lock, two changes both read the same open grade, and one fails in the one-open-grade index as a raw database error.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createStudentService, ServiceError } from "../src"
import { createPgScenario, pgUrl } from "./pg-fixture"

type Scenario = Awaited<ReturnType<typeof createPgScenario>>

describe.skipIf(!pgUrl)("concurrent grade changes (real PostgreSQL)", () => {
  let s: Scenario
  let students: ReturnType<typeof createStudentService>
  let grades: string[] = []
  let n = 0

  beforeAll(async () => {
    s = await createPgScenario("grade")
    students = createStudentService(s.db)
    grades = (
      await s.q(`SELECT id FROM grade_level ORDER BY ordinal LIMIT 5`)
    ).map((r) => String(r.id))
  })
  afterAll(async () => {
    await s?.close()
  })

  const student = (since?: string) =>
    s
      .id(
        `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`,
        [`G${++n}`, `Student ${n}`]
      )
      .then(async (id) => {
        if (since)
          await s.q(
            `INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,$3)`,
            [id, grades[0], since]
          )
        return id
      })

  const check = async (
    studentId: string,
    results: PromiseSettledResult<unknown>[]
  ) => {
    for (const r of results)
      if (r.status === "rejected") expect(r.reason).toBeInstanceOf(ServiceError)
    const ok = results.filter((r) => r.status === "fulfilled").length
    expect(ok).toBeGreaterThan(0)
    const open = await s.q(
      `SELECT id FROM student_level WHERE student_id = $1 AND to_date IS NULL`,
      [studentId]
    )
    expect(open.length).toBe(1)
    const audits = await s.q(
      `SELECT count(*)::int AS c FROM audit_log WHERE action = 'student.grade_change' AND entity_id = $1`,
      [studentId]
    )
    expect(audits[0]!.c).toBe(ok)
  }

  test("several first grades set at once for a student with none", async () => {
    for (let round = 0; round < 3; round++) {
      const id = await student()
      const r = await Promise.allSettled(
        grades.map((gradeLevelId) =>
          students.setGrade({ studentId: id, actor: s.root, gradeLevelId })
        )
      )
      await check(id, r)
    }
  })

  test("several changes at once for a student whose grade started in the past", async () => {
    for (let round = 0; round < 3; round++) {
      const id = await student("2020-01-01")
      const r = await Promise.allSettled(
        grades
          .slice(1)
          .map((gradeLevelId) =>
            students.setGrade({ studentId: id, actor: s.root, gradeLevelId })
          )
      )
      await check(id, r)
    }
  })
})
