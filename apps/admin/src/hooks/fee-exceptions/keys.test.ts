import { describe, expect, test } from "bun:test"

import { feeExceptionKeys } from "./keys"

const params = { page: 0, search: "", status: "active", courseId: "all", kind: "all" }

describe("fee exception query keys", () => {
  test("the list and the cards sit under the one root, so invalidating it reaches both", () => {
    expect(feeExceptionKeys.list(params, "2027-03-10").slice(0, 1)).toEqual([...feeExceptionKeys.all])
    expect(feeExceptionKeys.summary("2027-03-10").slice(0, 1)).toEqual([...feeExceptionKeys.all])
  })
  test("the organization's day is part of both keys, so a new day reads both again", () => {
    expect(feeExceptionKeys.list(params, "2027-03-10")).not.toEqual(feeExceptionKeys.list(params, "2027-03-11"))
    expect(feeExceptionKeys.summary("2027-03-10")).not.toEqual(feeExceptionKeys.summary("2027-03-11"))
    expect(feeExceptionKeys.list(params, "2027-03-10")).toEqual(feeExceptionKeys.list({ ...params }, "2027-03-10"))
    expect(feeExceptionKeys.summary(null)).not.toEqual(feeExceptionKeys.summary("2027-03-10"))
  })
  test("the list keys of different pages differ", () => {
    expect(feeExceptionKeys.list(params, "d")).not.toEqual(feeExceptionKeys.list({ ...params, page: 1 }, "d"))
  })
})

describe("the add form's lookup keys", () => {
  test("a search term and a student each have their own key, under the root", () => {
    expect(feeExceptionKeys.pickStudents("al")).not.toEqual(feeExceptionKeys.pickStudents("alb"))
    expect(feeExceptionKeys.pickEnrollments("s1")).not.toEqual(feeExceptionKeys.pickEnrollments("s2"))
    expect(feeExceptionKeys.pickStudents("al")).not.toEqual(feeExceptionKeys.pickEnrollments("al"))
    expect(feeExceptionKeys.pickStudents("al").slice(0, 1)).toEqual([...feeExceptionKeys.all])
    expect(feeExceptionKeys.pickEnrollments("s1").slice(0, 1)).toEqual([...feeExceptionKeys.all])
  })
})

describe("the lookup prefixes an enrolment change refreshes", () => {
  test("each prefix reaches every term and every student, and nothing else of the feature", () => {
    const starts = (key: readonly unknown[], prefix: readonly unknown[]) => prefix.every((part, i) => key[i] === part)
    expect(starts(feeExceptionKeys.pickStudents("al"), feeExceptionKeys.pickStudentsAll())).toBe(true)
    expect(starts(feeExceptionKeys.pickStudents("zzz"), feeExceptionKeys.pickStudentsAll())).toBe(true)
    expect(starts(feeExceptionKeys.pickEnrollments("s1"), feeExceptionKeys.pickEnrollmentsAll())).toBe(true)
    expect(starts(feeExceptionKeys.pickEnrollments("s1"), feeExceptionKeys.pickStudentsAll())).toBe(false)
    expect(starts(feeExceptionKeys.pickStudents("al"), feeExceptionKeys.pickEnrollmentsAll())).toBe(false)
    // The lists and the cards are not touched by an enrolment change.
    expect(starts(feeExceptionKeys.list(params, "d"), feeExceptionKeys.pickStudentsAll())).toBe(false)
    expect(starts(feeExceptionKeys.summary("d"), feeExceptionKeys.pickEnrollmentsAll())).toBe(false)
  })
})
