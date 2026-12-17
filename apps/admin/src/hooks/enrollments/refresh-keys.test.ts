import { describe, expect, test } from "bun:test"

import { courseKeys } from "@/hooks/courses/keys"
import { feeExceptionKeys } from "@/hooks/fee-exceptions/keys"
import { feeStructureKeys } from "@/hooks/fee-structures/keys"
import { intakeKeys } from "@/hooks/intakes/keys"
import { studentKeys } from "@/hooks/students/keys"
import { enrollmentKeys } from "./keys"
import { keysToRefreshAfterChange } from "./use-enrollment-mutations"

const covers = (key: readonly unknown[]) =>
  keysToRefreshAfterChange().some((prefix) => prefix.every((part, i) => key[i] === part))

describe("what an enrolment change refreshes", () => {
  test("the lists it moves: seats, fee options, the student directory", () => {
    expect(covers(enrollmentKeys.ofStudent("s1"))).toBe(true)
    expect(covers(courseKeys.all)).toBe(true)
    expect(covers(intakeKeys.all)).toBe(true)
    expect(covers(feeStructureKeys.all)).toBe(true)
    expect(covers(studentKeys.lists())).toBe(true)
  })
  test("the add-exception form's pickers, for every search term and every student", () => {
    expect(covers(feeExceptionKeys.pickStudents("al"))).toBe(true)
    expect(covers(feeExceptionKeys.pickStudents("another"))).toBe(true)
    expect(covers(feeExceptionKeys.pickEnrollments("s1"))).toBe(true)
  })
  test("but not the exception lists or cards, which an enrolment change does not alter", () => {
    expect(covers(feeExceptionKeys.list({ page: 0, search: "", status: "active", courseId: "all", kind: "all" }, "d"))).toBe(false)
    expect(covers(feeExceptionKeys.summary("d"))).toBe(false)
  })
})
