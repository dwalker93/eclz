import { describe, expect, test } from "bun:test"

import {
  attended,
  changedEntries,
  createBody,
  createProblems,
  creatableCourses,
  draftProblem,
  draftsFromRoster,
  effectiveMode,
  emptyCreateForm,
  NOTE_MAX,
  tallyText,
  unmarkedCount,
} from "./attendance-form"
import type { DraftMark, OptionCourse, RosterStudent } from "./types"

const student = (id: string, over: Partial<RosterStudent> = {}): RosterStudent => ({
  studentId: id,
  studentNo: `S-${id}`,
  name: `Student ${id}`,
  enrollmentId: `e${id}`,
  restricted: false,
  status: null,
  attendedVia: null,
  note: null,
  ...over,
})

describe("drafts", () => {
  test("start from what is saved", () => {
    const d = draftsFromRoster([student("1", { status: "present", attendedVia: "online", note: "hi" }), student("2")])
    expect(d["1"]).toEqual({ status: "present", attendedVia: "online", note: "hi" })
    expect(d["2"]).toEqual({ status: null, attendedVia: "", note: "" })
  })
  test("attended is present or late only", () => {
    expect(attended("present")).toBe(true)
    expect(attended("late")).toBe(true)
    expect(attended("absent")).toBe(false)
    expect(attended("excused")).toBe(false)
    expect(attended(null)).toBe(false)
  })
})

describe("changedEntries", () => {
  const roster = [student("1"), student("2", { status: "present", attendedVia: "physical" }), student("3")]
  test("nothing changed sends nothing", () => {
    expect(changedEntries(roster, draftsFromRoster(roster), "physical")).toEqual([])
  })
  test("only the changed rows; a row with no status is not a mark", () => {
    const d = draftsFromRoster(roster)
    d["1"] = { status: "absent", attendedVia: "", note: "" }
    d["2"] = { status: "present", attendedVia: "physical", note: "" }
    expect(changedEntries(roster, d, "physical")).toEqual([{ studentId: "1", status: "absent" }])
  })
  test("a changed status or note on a marked row is sent", () => {
    const d = draftsFromRoster(roster)
    d["2"] = { status: "late", attendedVia: "physical", note: "  bus  " }
    expect(changedEntries(roster, d, "physical")).toEqual([{ studentId: "2", status: "late", note: "bus" }])
    d["2"] = { status: "present", attendedVia: "physical", note: "x" }
    expect(changedEntries(roster, d, "physical")).toEqual([{ studentId: "2", status: "present", note: "x" }])
  })
  test("a changed via on an attending row is sent for a hybrid session only", () => {
    const d = draftsFromRoster(roster)
    d["2"] = { status: "present", attendedVia: "online", note: "" }
    expect(changedEntries(roster, d, "hybrid")).toEqual([{ studentId: "2", status: "present", attendedVia: "online" }])
    expect(changedEntries(roster, d, "online")).toEqual([{ studentId: "2", status: "present" }])
  })
  test("a hybrid present with no via leaves the choice to the student's preference", () => {
    const d = draftsFromRoster(roster)
    d["1"] = { status: "present", attendedVia: "", note: "" }
    expect(changedEntries(roster, d, "hybrid")).toEqual([{ studentId: "1", status: "present" }])
  })
  test("a via left on an absent row is ignored", () => {
    const d = draftsFromRoster(roster)
    d["3"] = { status: "absent", attendedVia: "online", note: "" }
    expect(changedEntries(roster, d, "hybrid")).toEqual([{ studentId: "3", status: "absent" }])
  })
  test("a via change on an absent saved row is not a change", () => {
    const r = [student("4", { status: "absent" })]
    const d: Record<string, DraftMark> = { "4": { status: "absent", attendedVia: "online", note: "" } }
    expect(changedEntries(r, d, "hybrid")).toEqual([])
  })
  test("a note typed on a row with no status is not a mark", () => {
    const d = draftsFromRoster(roster)
    d["1"] = { status: null, attendedVia: "", note: "typed first" }
    expect(changedEntries(roster, d, "physical")).toEqual([])
  })
  test("a row missing from the drafts is skipped", () => {
    expect(changedEntries(roster, {}, "physical")).toEqual([])
  })
})

describe("draftProblem, counts and tally", () => {
  test("a note over the limit stops the save and names the student", () => {
    const r = [student("1")]
    expect(draftProblem(r, { "1": { status: "present", attendedVia: "", note: "x".repeat(NOTE_MAX) } })).toBeNull()
    expect(draftProblem(r, { "1": { status: "present", attendedVia: "", note: "x".repeat(NOTE_MAX + 1) } })).toContain("Student 1")
  })
  test("unmarkedCount and tallyText follow the saved statuses", () => {
    const r = [student("1", { status: "present" }), student("2", { status: "present" }), student("3", { status: "late" }), student("4")]
    expect(unmarkedCount(r)).toBe(1)
    expect(tallyText(r)).toBe("2 present, 1 late")
    expect(tallyText([student("9")])).toBe("Nothing marked yet")
    expect(tallyText([student("1", { status: "excused" }), student("2", { status: "absent" })])).toBe("1 absent, 1 excused")
  })
})

describe("create session form", () => {
  const course = (over: Partial<OptionCourse> = {}): OptionCourse => ({
    id: "c1",
    name: "Maths",
    branchId: "b1",
    branchName: "Colombo",
    kind: "class",
    status: "active",
    deliveryMode: "physical",
    attendanceEnabled: true,
    creatable: true,
    intakes: [],
    ...over,
  })
  const ok = { ...emptyCreateForm("2026-12-16"), courseId: "c1", startsAt: "09:00", endsAt: "11:00" }

  test("starts on the organization's day", () => {
    expect(emptyCreateForm("2026-12-16").sessionDate).toBe("2026-12-16")
    expect(emptyCreateForm(null).sessionDate).toBe("")
  })
  test("a complete form has no problems", () => {
    expect(createProblems(ok, course())).toEqual({})
  })
  test("each field's problem", () => {
    expect(createProblems(ok, undefined).courseId).toBeDefined()
    expect(createProblems({ ...ok, sessionDate: "2026-02-30" }, course()).sessionDate).toBeDefined()
    expect(createProblems({ ...ok, sessionDate: "" }, course()).sessionDate).toBeDefined()
    expect(createProblems({ ...ok, startsAt: "9:00" }, course()).startsAt).toBeDefined()
    expect(createProblems({ ...ok, startsAt: "24:00" }, course()).startsAt).toBeDefined()
    expect(createProblems({ ...ok, endsAt: "" }, course()).endsAt).toBeDefined()
  })
  test("the end must be after the start", () => {
    expect(createProblems({ ...ok, endsAt: "09:00" }, course()).endsAt).toContain("after")
    expect(createProblems({ ...ok, endsAt: "08:00" }, course()).endsAt).toContain("after")
    expect(createProblems({ ...ok, endsAt: "09:01" }, course()).endsAt).toBeUndefined()
  })
  test("the topic limit", () => {
    expect(createProblems({ ...ok, topic: "x".repeat(200) }, course()).topic).toBeUndefined()
    expect(createProblems({ ...ok, topic: "x".repeat(201) }, course()).topic).toBeDefined()
  })
  test("the mode is the chosen one, else the course's", () => {
    expect(effectiveMode({ deliveryMode: "" }, course({ deliveryMode: "hybrid" }))).toBe("hybrid")
    expect(effectiveMode({ deliveryMode: "online" }, course({ deliveryMode: "hybrid" }))).toBe("online")
    expect(effectiveMode({ deliveryMode: "" }, undefined)).toBe("physical")
  })
  test("a physical session has no meeting link", () => {
    expect(createProblems({ ...ok, meetingProvider: "zoom" }, course()).meetingProvider).toContain("in-person")
    expect(createProblems({ ...ok, meetingUrl: "https://x.example" }, course()).meetingProvider).toBeDefined()
    expect(createProblems({ ...ok, meetingProvider: "zoom", meetingUrl: "https://x.example" }, course({ deliveryMode: "online" }))).toEqual({})
    expect(createProblems({ ...ok, deliveryMode: "physical", meetingProvider: "zoom" }, course({ deliveryMode: "online" })).meetingProvider).toBeDefined()
  })
  test("a link needs a provider and a web address", () => {
    const online = course({ deliveryMode: "online" })
    expect(createProblems({ ...ok, meetingUrl: "https://x.example" }, online).meetingProvider).toBe("Choose the meeting provider.")
    expect(createProblems({ ...ok, meetingProvider: "zoom", meetingUrl: "not a url" }, online).meetingUrl).toBeDefined()
    expect(createProblems({ ...ok, meetingProvider: "zoom", meetingUrl: "ftp://x.example" }, online).meetingUrl).toBeDefined()
    expect(createProblems({ ...ok, meetingProvider: "zoom", meetingUrl: "http://x.example" }, online).meetingUrl).toBeUndefined()
  })
  test("the body leaves empty parts out", () => {
    expect(createBody(ok, course())).toEqual({ courseId: "c1", sessionDate: "2026-12-16", startsAt: "09:00", endsAt: "11:00" })
  })
  test("the body carries the intake, topic, mode and meeting", () => {
    const f = { ...ok, intakeId: "i1", topic: "  Algebra ", deliveryMode: "online" as const, meetingProvider: "teams" as const, meetingUrl: " https://x.example " }
    expect(createBody(f, course())).toEqual({
      courseId: "c1",
      sessionDate: "2026-12-16",
      startsAt: "09:00",
      endsAt: "11:00",
      intakeId: "i1",
      topic: "Algebra",
      deliveryMode: "online",
      meeting: { provider: "teams", url: "https://x.example" },
    })
  })
  test("a provider without a link is sent alone; no meeting for a physical session", () => {
    expect(createBody({ ...ok, meetingProvider: "zoom" }, course({ deliveryMode: "online" })).meeting).toEqual({ provider: "zoom" })
    expect(createBody({ ...ok, meetingProvider: "zoom" }, course()).meeting).toBeUndefined()
  })
  test("creatableCourses keeps only creatable ones", () => {
    expect(creatableCourses([course(), course({ id: "c2", creatable: false })]).map((c) => c.id)).toEqual(["c1"])
    expect(creatableCourses(undefined)).toEqual([])
  })
})

import { isDirty, mergeDrafts } from "./attendance-form"

describe("mergeDrafts and isDirty", () => {
  const before = [student("1"), student("2"), student("3", { status: "absent" })]
  test("an untouched row takes the new saved value", () => {
    const after = [student("1", { status: "present" }), student("2"), student("3", { status: "absent" })]
    const merged = mergeDrafts(before, after, draftsFromRoster(before))
    expect(merged["1"]?.status).toBe("present")
  })
  test("a touched row keeps the draft", () => {
    const d = draftsFromRoster(before)
    d["1"] = { status: "late", attendedVia: "", note: "" }
    const after = [student("1", { status: "present" }), student("2"), student("3", { status: "absent" })]
    expect(mergeDrafts(before, after, d)["1"]?.status).toBe("late")
  })
  test("a touched note counts as touched", () => {
    const d = draftsFromRoster(before)
    d["3"] = { status: "absent", attendedVia: "", note: "sick" }
    const after = [student("3", { status: "excused" })]
    expect(mergeDrafts(before, after, d)["3"]?.note).toBe("sick")
  })
  test("a student who left is dropped and one who joined starts from what is saved", () => {
    const after = [student("1"), student("9", { status: "late" })]
    const merged = mergeDrafts(before, after, draftsFromRoster(before))
    expect(Object.keys(merged).sort()).toEqual(["1", "9"])
    expect(merged["9"]?.status).toBe("late")
  })
  test("isDirty is true only for a chosen status that differs from what is saved", () => {
    const d = draftsFromRoster(before)
    expect(isDirty(before, d)).toBe(false)
    d["1"] = { status: "present", attendedVia: "", note: "" }
    expect(isDirty(before, d)).toBe(true)
    d["1"] = { status: null, attendedVia: "", note: "typed" }
    expect(isDirty(before, d)).toBe(false)
  })
})
