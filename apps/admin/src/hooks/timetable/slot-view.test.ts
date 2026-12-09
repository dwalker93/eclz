import { describe, expect, test } from "bun:test"

import {
  filterOptions,
  filterSessions,
  filterSlots,
  hasFilters,
  NO_FILTERS,
  sessionLinkLabel,
  usage,
  weekdayName,
} from "./slot-view"
import type { SessionRow, SlotRow } from "./types"

const mk = (
  id: string,
  o: {
    branch?: string
    course?: string
    grade?: string
    teacher?: string
    mode?: string
    room?: string | null
    weekday?: number
  } = {}
): SlotRow => ({
  id,
  weekday: o.weekday ?? 1,
  startsAt: "09:00",
  endsAt: "10:00",
  room: o.room === undefined ? "R1" : o.room,
  intake: null,
  branch: {
    id: o.branch ?? "b1",
    name: o.branch ? `Branch ${o.branch}` : "Branch b1",
  },
  course: {
    id: o.course ?? `c-${id}`,
    name: `Course ${o.course ?? id}`,
    kind: "class",
    status: "active",
    deliveryMode: (o.mode ?? "physical") as SlotRow["course"]["deliveryMode"],
    subjectName: "Science",
    grades: o.grade ? [{ id: o.grade, name: `Grade ${o.grade}` }] : [],
    lecturers: o.teacher
      ? [{ id: o.teacher, fullName: `Teacher ${o.teacher}` }]
      : [],
  },
})
const slots = [
  mk("1", { grade: "g1", teacher: "t1" }),
  mk("2", {
    branch: "b2",
    grade: "g2",
    teacher: "t2",
    mode: "online",
    room: null,
  }),
  mk("3", { course: "c-1", weekday: 4, grade: "g1", teacher: "t1" }),
]
const session = (
  id: string,
  courseId: string,
  topic: string | null = null
): SessionRow => ({
  id,
  courseId,
  courseName: `Course ${courseId}`,
  branchName: "B",
  sessionDate: "2027-01-01",
  startsAt: "09:00",
  endsAt: "10:00",
  startsAtExact: "09:00:00",
  asOf: "2027-01-01",
  topic,
  deliveryMode: "physical",
  status: "scheduled",
  meetingProvider: null,
})

describe("weekdays", () => {
  test("ISO numbering", () => {
    expect([
      weekdayName(1),
      weekdayName(4),
      weekdayName(7),
      weekdayName(0),
      weekdayName(8),
    ]).toEqual(["Monday", "Thursday", "Sunday", "", ""])
  })
})

describe("filterSlots", () => {
  test("no filters keeps everything", () => {
    expect(filterSlots(slots, NO_FILTERS)).toHaveLength(3)
    expect(hasFilters(NO_FILTERS)).toBe(false)
  })
  test("each filter narrows", () => {
    expect(
      filterSlots(slots, { ...NO_FILTERS, branch: "b2" }).map((s) => s.id)
    ).toEqual(["2"])
    expect(
      filterSlots(slots, { ...NO_FILTERS, course: "c-1" }).map((s) => s.id)
    ).toEqual(["1", "3"])
    expect(
      filterSlots(slots, { ...NO_FILTERS, grade: "g2" }).map((s) => s.id)
    ).toEqual(["2"])
    expect(
      filterSlots(slots, { ...NO_FILTERS, teacher: "t1" }).map((s) => s.id)
    ).toEqual(["1", "3"])
    expect(
      filterSlots(slots, { ...NO_FILTERS, delivery: "online" }).map((s) => s.id)
    ).toEqual(["2"])
  })
  test("filters combine", () => {
    expect(
      filterSlots(slots, { ...NO_FILTERS, teacher: "t1", branch: "b2" })
    ).toEqual([])
  })
  test("search is case-insensitive over course, teacher, grade, branch and room", () => {
    expect(
      filterSlots(slots, { ...NO_FILTERS, query: " teacher t2 " }).map(
        (s) => s.id
      )
    ).toEqual(["2"])
    expect(
      filterSlots(slots, { ...NO_FILTERS, query: "GRADE G1" }).map((s) => s.id)
    ).toEqual(["1", "3"])
    expect(
      filterSlots(slots, { ...NO_FILTERS, query: "r1" }).map((s) => s.id)
    ).toEqual(["1", "3"])
    expect(
      filterSlots(slots, { ...NO_FILTERS, query: "branch b2" }).map((s) => s.id)
    ).toEqual(["2"])
    expect(hasFilters({ ...NO_FILTERS, query: " x" })).toBe(true)
  })
})

describe("filterSessions", () => {
  const sessions = [
    session("a", "c-1", "Waves"),
    session("b", "c-2"),
    session("c", "c-other", "Waves"),
  ]
  test("no filter shows every session, even of courses without a slot", () => {
    expect(filterSessions(sessions, slots, NO_FILTERS)).toHaveLength(3)
  })
  test("a filter keeps sessions of courses with a matching slot", () => {
    expect(
      filterSessions(sessions, slots, { ...NO_FILTERS, teacher: "t1" }).map(
        (s) => s.id
      )
    ).toEqual(["a"])
  })
  test("branch and course are read from the session, so a course without a weekly slot is still found", () => {
    const branchName = slots.find((x) => x.branch.id === "b2")!.branch.name
    const mixed = [
      { ...session("a", "c-1"), branchName: "Elsewhere" },
      { ...session("b", "c-no-slot"), branchName },
      { ...session("c", "c-2"), branchName },
    ]
    expect(
      filterSessions(mixed, slots, { ...NO_FILTERS, branch: "b2" }).map(
        (s) => s.id
      )
    ).toEqual(["b", "c"])
    expect(
      filterSessions(mixed, slots, { ...NO_FILTERS, course: "c-no-slot" }).map(
        (s) => s.id
      )
    ).toEqual(["b"])
  })
  test("delivery is read from the session, so a course without a slot is still found", () => {
    const mixed = [
      { ...session("a", "c-1"), deliveryMode: "online" as const },
      { ...session("b", "c-no-slot"), deliveryMode: "online" as const },
      { ...session("c", "c-2"), deliveryMode: "physical" as const },
    ]
    expect(
      filterSessions(mixed, slots, { ...NO_FILTERS, delivery: "online" }).map(
        (s) => s.id
      )
    ).toEqual(["a", "b"])
  })
  test("search looks at course name and topic", () => {
    expect(
      filterSessions(sessions, slots, { ...NO_FILTERS, query: "waves" }).map(
        (s) => s.id
      )
    ).toEqual(["a", "c"])
    expect(
      filterSessions(sessions, slots, {
        ...NO_FILTERS,
        query: "waves",
        teacher: "t1",
      }).map((s) => s.id)
    ).toEqual(["a"])
  })
})

describe("options and usage", () => {
  test("options start with all and list each choice once, by label", () => {
    const o = filterOptions(slots)
    expect(o.branch.map((x) => x.value)).toEqual(["all", "b1", "b2"])
    expect(o.grade.map((x) => x.value)).toEqual(["all", "g1", "g2"])
    expect(o.teacher.map((x) => x.value)).toEqual(["all", "t1", "t2"])
    expect(o.course[0]).toEqual({ value: "all", label: "All courses" })
    expect(o.course.filter((x) => x.value === "c-1")).toHaveLength(1)
  })
  test("usage counts slots, distinct courses and branches", () => {
    expect(usage(slots)).toEqual({ slots: 3, courses: 2, branches: 2 })
    expect(usage([])).toEqual({ slots: 0, courses: 0, branches: 0 })
  })
})

describe("sessionLinkLabel", () => {
  test("by status and provider", () => {
    const base = session("x", "c")
    expect(
      sessionLinkLabel(
        { ...base, status: "cancelled", meetingProvider: "zoom" },
        "Online"
      )
    ).toBe("Online · link withdrawn")
    expect(
      sessionLinkLabel({ ...base, meetingProvider: "zoom" }, "Online")
    ).toBe("Online · Zoom meeting")
    expect(
      sessionLinkLabel({ ...base, meetingProvider: "teams" }, "Online")
    ).toBe("Online · Teams meeting")
    expect(
      sessionLinkLabel({ ...base, meetingProvider: "other" }, "Online")
    ).toBe("Online · online meeting")
    expect(sessionLinkLabel(base, "Physical")).toBe(
      "Physical · no meeting provider"
    )
  })
})
