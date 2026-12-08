import { describe, expect, test } from "bun:test"

import { enrollmentKeys } from "./keys"

describe("enrolment query keys", () => {
  test("both lists sit under the root, so invalidating `all` reaches them", () => {
    for (const key of [
      enrollmentKeys.ofStudent("s"),
      enrollmentKeys.ofCourse("c"),
    ]) {
      expect(key.slice(0, enrollmentKeys.all.length)).toEqual([
        ...enrollmentKeys.all,
      ])
    }
  })
  test("a student and a course with the same id are different queries", () => {
    expect(enrollmentKeys.ofStudent("x")).not.toEqual(
      enrollmentKeys.ofCourse("x")
    )
  })
})
