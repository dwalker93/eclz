import { describe, expect, test } from "bun:test"

import {
  accessLabel,
  dayBefore,
  paidAccessNotice,
  enrollableCourses,
  feeChoice,
  feeOptionsFor,
  lastAccessDay,
  needsIntake,
  openIntakesOf,
  seatsLeft,
  statusLabel,
} from "./enrollment-view"
import type { CourseRow } from "@/hooks/courses/types"
import type { FeeStructureRow } from "@/hooks/fee-structures/types"
import type { IntakeRow } from "@/hooks/intakes/types"

const fee = (
  id: string,
  o: {
    courseId?: string
    intake?: string | null
    isDefault?: boolean
    isActive?: boolean
  } = {}
) =>
  ({
    id,
    name: id,
    course: { id: o.courseId ?? "c1" },
    intake: o.intake ? { id: o.intake, name: o.intake } : null,
    isDefault: o.isDefault ?? false,
    isActive: o.isActive ?? true,
  }) as unknown as FeeStructureRow
const course = (o: Partial<CourseRow> = {}) =>
  ({
    id: "c1",
    status: "active",
    kind: "class",
    learningMode: "scheduled",
    capacity: null,
    activeEnrollments: 0,
    ...o,
  }) as CourseRow
const intake = (o: Partial<IntakeRow> = {}) =>
  ({
    id: "i1",
    status: "open",
    capacity: null,
    enrolledCount: 0,
    program: { id: "c1" },
    ...o,
  }) as IntakeRow

describe("dates", () => {
  test("the last day with access is the day before the exclusive end", () => {
    expect(dayBefore("2027-03-10")).toBe("2027-03-09")
    expect(dayBefore("2027-03-01")).toBe("2027-02-28")
    expect(dayBefore("2028-03-01")).toBe("2028-02-29")
    expect(dayBefore("2027-01-01")).toBe("2026-12-31")
    expect(lastAccessDay({ accessEndsOn: "2027-06-01" })).toBe("2027-05-31")
    expect(lastAccessDay({ accessEndsOn: null })).toBeNull()
  })
  test("labels", () => {
    expect(statusLabel("dropped")).toBe("Dropped")
    expect(statusLabel("weird")).toBe("weird")
  })
})

describe("choices", () => {
  test("only active courses can be enrolled into", () => {
    expect(
      enrollableCourses([
        course({ id: "a" }),
        course({ id: "b", status: "draft" }),
        course({ id: "c", status: "closed" }),
      ]).map((c) => c.id)
    ).toEqual(["a"])
  })
  test("only scheduled programs need an intake", () => {
    expect(needsIntake({ kind: "program", learningMode: "scheduled" })).toBe(
      true
    )
    expect(needsIntake({ kind: "program", learningMode: "self_paced" })).toBe(
      false
    )
    expect(needsIntake({ kind: "class", learningMode: "scheduled" })).toBe(
      false
    )
  })
  test("open intakes of the program only", () => {
    const list = [
      intake({ id: "a" }),
      intake({ id: "b", status: "closed" }),
      intake({ id: "c", program: { id: "other" } as IntakeRow["program"] }),
    ]
    expect(openIntakesOf(list, "c1").map((i) => i.id)).toEqual(["a"])
  })
})

describe("seats", () => {
  test("without an intake the course limit decides", () => {
    expect(
      seatsLeft(course({ capacity: 10, activeEnrollments: 4 }), null)
    ).toBe(6)
    expect(
      seatsLeft(course({ capacity: 10, activeEnrollments: 12 }), null)
    ).toBe(0)
    expect(seatsLeft(course({ capacity: null }), null)).toBeNull()
  })
  test("with an intake only the intake limit decides", () => {
    expect(
      seatsLeft(
        course({ capacity: 1, activeEnrollments: 1 }),
        intake({ capacity: 5, enrolledCount: 2 })
      )
    ).toBe(3)
    expect(
      seatsLeft(
        course({ capacity: 1, activeEnrollments: 1 }),
        intake({ capacity: null })
      )
    ).toBeNull()
  })
})

describe("fee options", () => {
  const all = [
    fee("a", { isDefault: true }),
    fee("b"),
    fee("c", { intake: "i1" }),
    fee("d", { intake: "i2" }),
    fee("e", { isActive: false }),
    fee("x", { courseId: "other" }),
  ]
  test("active options of the course that fit the intake", () => {
    expect(feeOptionsFor(all, "c1", null).map((s) => s.id)).toEqual(["a", "b"])
    expect(feeOptionsFor(all, "c1", "i1").map((s) => s.id)).toEqual([
      "a",
      "b",
      "c",
    ])
  })
  test("no fee structure at all is free", () => {
    expect(feeChoice([], null)).toEqual({ kind: "free" })
  })
  test("the course default applies, and an intake default wins over it", () => {
    const a = fee("a", { isDefault: true })
    const c = fee("c", { intake: "i1", isDefault: true })
    expect(feeChoice([a, fee("b")], null)).toEqual({ kind: "auto", option: a })
    expect(feeChoice([a, c], "i1")).toEqual({ kind: "auto", option: c })
    expect(feeChoice([a, c], "i2")).toEqual({ kind: "auto", option: a })
  })
  test("one active option is used without a default; several need a choice", () => {
    const only = fee("only")
    expect(feeChoice([only], null)).toEqual({ kind: "auto", option: only })
    expect(feeChoice([only, fee("two")], null)).toEqual({ kind: "choose" })
  })
  test("structures that exist but are all inactive need a choice, not free", () => {
    expect(feeChoice([fee("old", { isActive: false })], null)).toEqual({
      kind: "choose",
    })
  })
})

describe("the access badge", () => {
  const e = (o: Partial<Parameters<typeof accessLabel>[0]> = {}) => ({
    status: "active",
    accessStatus: "active",
    accessStartsOn: "2027-01-01",
    accessEndsOn: null as string | null,
    ...o,
  })
  test("access is in effect inside its range, and the end day is the first without it", () => {
    expect(accessLabel(e(), "2027-03-10")).toBe("Access active")
    expect(accessLabel(e({ accessEndsOn: "2027-04-01" }), "2027-03-31")).toBe("Access active")
    expect(accessLabel(e({ accessEndsOn: "2027-04-01" }), "2027-04-01")).toBe("No access")
    expect(accessLabel(e({ accessStartsOn: "2027-03-10" }), "2027-03-10")).toBe("Access active")
    expect(accessLabel(e({ accessStartsOn: "2027-03-11" }), "2027-03-10")).toBe("No access")
  })
  test("a completed enrolment keeps its access until the end; a dropped or transferred one has none", () => {
    expect(accessLabel(e({ status: "completed" }), "2027-03-10")).toBe("Access active")
    expect(accessLabel(e({ status: "dropped" }), "2027-03-10")).toBe("No access")
    expect(accessLabel(e({ status: "transferred" }), "2027-03-10")).toBe("No access")
  })
  test("the overdue overlay shows as restricted only while access would otherwise be in effect", () => {
    expect(accessLabel(e({ accessStatus: "restricted" }), "2027-03-10")).toBe("Restricted")
    expect(accessLabel(e({ accessStatus: "restricted", status: "dropped" }), "2027-03-10")).toBe("No access")
    expect(accessLabel(e({ accessStatus: "restricted", accessEndsOn: "2027-03-01" }), "2027-03-10")).toBe("No access")
  })
})

describe("the paid access line in the drop dialog", () => {
  test("names the last day with access in the display format, the day before the exclusive end", () => {
    expect(paidAccessNotice({ accessEndsOn: "2027-06-11" })).toBe(
      "Paid access already runs only until 10 Jun 2027; it will not be extended."
    )
    expect(paidAccessNotice({ accessEndsOn: "2027-03-01" })).toContain("28 Feb 2027")
    expect(paidAccessNotice({ accessEndsOn: "2028-03-01" })).toContain("29 Feb 2028")
    expect(paidAccessNotice({ accessEndsOn: "2027-01-01" })).toContain("31 Dec 2026")
  })
  test("says nothing when access has no end", () => {
    expect(paidAccessNotice({ accessEndsOn: null })).toBeNull()
  })
})
