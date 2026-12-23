import { describe, expect, test } from "bun:test"

import { clockTime, dayHeading, dayKey, groupByDay, initials, listQuery, listTime, newThreadErrors, peopleSummary } from "./message-view"

const tz = "Asia/Colombo"
const now = new Date("2026-11-16T10:00:00Z")

describe("message view", () => {
  test("days and times follow the organization's time zone", () => {
    expect(dayKey("2026-11-15T19:00:00Z", tz)).toBe("2026-11-16")
    expect(clockTime("2026-11-16T09:35:00Z", tz).toLowerCase()).toBe("3:05 pm")
    expect(dayHeading("2026-11-16", tz, now)).toBe("Today")
    expect(dayHeading("2026-11-15", tz, now)).toBe("Yesterday")
    expect(dayHeading("2026-11-01", tz, now)).toBe("1 Nov 2026")
    expect(listTime("2026-11-15T19:00:00Z", tz, now).toLowerCase()).toBe("12:30 am")
    expect(listTime("2026-11-02T10:00:00Z", tz, now)).toBe("2 Nov")
    expect(listTime("2025-11-02T10:00:00Z", tz, now)).toBe("2 Nov 2025")
  })

  test("messages group under the day they were sent", () => {
    const m = (id: string, sentAt: string) => ({ id, sentAt, senderId: "a", senderName: "A", body: id })
    const groups = groupByDay([m("1", "2026-11-15T10:00:00Z"), m("2", "2026-11-15T19:00:00Z"), m("3", "2026-11-16T05:00:00Z")], tz)
    expect(groups.map((g) => [g.day, g.messages.map((x) => x.id)])).toEqual([["2026-11-15", ["1"]], ["2026-11-16", ["2", "3"]]])
  })

  test("names and the list query", () => {
    expect(initials("amal k perera")).toBe("AP")
    expect(initials("amal")).toBe("A")
    expect(initials("  ")).toBe("?")
    expect(peopleSummary([])).toBe("Only you")
    expect(peopleSummary([{ name: "A" }, { name: "B" }])).toBe("A, B")
    expect(peopleSummary([{ name: "A" }, { name: "B" }, { name: "C" }])).toBe("A, B +1")
    expect(peopleSummary([{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }])).toBe("A, B +2")
    expect(listQuery({ search: "  ", unreadOnly: false, limit: 30 })).toBe("limit=30")
    expect(listQuery({ search: " a b ", unreadOnly: true, limit: 60 })).toBe("limit=60&search=a+b&unread=true")
  })

  test("a new conversation needs a subject and someone to send it to", () => {
    const ok = { subject: "x", participantIds: ["a"], courseId: null, body: "" }
    expect(newThreadErrors(ok)).toEqual([])
    expect(newThreadErrors({ ...ok, subject: " ", participantIds: [] })).toEqual(["Subject is required.", "Select at least one person."])
    expect(newThreadErrors({ ...ok, subject: "s".repeat(201) })).toHaveLength(1)
    expect(newThreadErrors({ ...ok, body: "b".repeat(4001) })).toHaveLength(1)
    expect(newThreadErrors({ ...ok, participantIds: Array(51).fill("a") })).toHaveLength(1)
  })
})
