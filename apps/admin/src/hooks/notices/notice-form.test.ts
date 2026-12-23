import { describe, expect, test } from "bun:test"

import { addTarget, draftOf, emptyDraft, fromLocalInput, targetsForNewBranch, toLocalInput, validateEdit, validateNew, MAX_TARGETS } from "./notice-form"
import { audienceSummary, emptyFilters, hasFilters, listQuery } from "./notice-view"
import type { NoticeRow, NoticeTarget } from "./types"

const tz = "Asia/Colombo"
const now = new Date("2026-11-16T10:00:00Z") // 15:30 in Colombo
const everyone: NoticeTarget = { type: "all", id: null, label: "Everyone" }
const grade: NoticeTarget = { type: "grade", id: "g1", label: "Grade 1" }
const course: NoticeTarget = { type: "course", id: "c1", label: "Algebra" }
const student: NoticeTarget = { type: "student", id: "s1", label: "Amal" }
const draft = { ...emptyDraft, title: " Holiday ", body: " Closed ", targets: [everyone] }

describe("new notice", () => {
  test("publish now sends no publish time and a trimmed, branch-less body", () => {
    expect(validateNew(draft, tz, now).body).toEqual({ branchId: null, title: "Holiday", body: "Closed", expiresAt: null, targets: [{ type: "all" }] })
    expect(validateNew({ ...draft, branch: "b1", targets: [grade] }, tz, now).body).toMatchObject({ branchId: "b1", targets: [{ type: "grade", id: "g1" }] })
  })

  test("times are read in the organization's timezone", () => {
    const r = validateNew({ ...draft, publish: "schedule", publishAt: "2026-11-17T08:00", expiresAt: "2026-11-18T08:00" }, tz, now)
    expect(r.body).toMatchObject({ publishAt: "2026-11-17T02:30:00.000Z", expiresAt: "2026-11-18T02:30:00.000Z" })
  })

  test("refuses empty or long text, no audience, a past schedule and an expiry that is not later", () => {
    expect(Object.keys(validateNew(emptyDraft, tz, now).errors!)).toEqual(["title", "body", "targets"])
    expect(validateNew({ ...draft, title: "x".repeat(201) }, tz, now).errors).toHaveProperty("title")
    expect(validateNew({ ...draft, body: "x".repeat(10001) }, tz, now).errors).toHaveProperty("body")
    expect(validateNew({ ...draft, publish: "schedule" }, tz, now).errors).toHaveProperty("publishAt")
    expect(validateNew({ ...draft, publish: "schedule", publishAt: "2026-11-16T15:30" }, tz, now).errors).toHaveProperty("publishAt")
    expect(validateNew({ ...draft, expiresAt: "2026-11-16T15:30" }, tz, now).errors).toHaveProperty("expiresAt")
    expect(validateNew({ ...draft, publish: "schedule", publishAt: "2026-11-18T08:00", expiresAt: "2026-11-17T08:00" }, tz, now).errors).toHaveProperty("expiresAt")
    expect(validateNew({ ...draft, expiresAt: "2026-11-16" }, tz, now).errors).toHaveProperty("expiresAt")
  })
})

const row: NoticeRow = {
  id: "n1", title: "Old", body: "Body", branchId: null, branchName: null, authorName: "A",
  publishedAt: "2026-11-10T03:30:00.000Z", expiresAt: "2026-11-20T03:30:45.000Z", state: "published", targets: [everyone],
}

describe("edit", () => {
  const opened = draftOf(row, tz)

  test("sends only what changed, so an untouched expiry keeps its seconds", () => {
    expect(opened.expiresAt).toBe("2026-11-20T09:00")
    expect(validateEdit(opened, opened, row.publishedAt, tz).body).toEqual({})
    expect(validateEdit({ ...opened, title: "New" }, opened, row.publishedAt, tz).body).toEqual({ title: "New" })
    expect(validateEdit({ ...opened, body: "More" }, opened, row.publishedAt, tz).body).toEqual({ body: "More" })
    expect(validateEdit({ ...opened, expiresAt: "" }, opened, row.publishedAt, tz).body).toEqual({ expiresAt: null })
    expect(validateEdit({ ...opened, expiresAt: "2026-11-21T09:00" }, opened, row.publishedAt, tz).body).toEqual({ expiresAt: "2026-11-21T03:30:00.000Z" })
  })

  test("refuses an empty title and an expiry at or before the publish time", () => {
    expect(validateEdit({ ...opened, title: " " }, opened, row.publishedAt, tz).errors).toHaveProperty("title")
    expect(validateEdit({ ...opened, expiresAt: "2026-11-10T09:00" }, opened, row.publishedAt, tz).errors).toHaveProperty("expiresAt")
    expect(validateEdit({ ...opened, expiresAt: "2026-11-1" }, opened, row.publishedAt, tz).errors).toHaveProperty("expiresAt")
  })
})

describe("targets, times and queries", () => {
  test("Everyone and specific targets replace each other; duplicates are ignored", () => {
    expect(addTarget([grade, course], everyone)).toEqual([everyone])
    expect(addTarget([everyone], grade)).toEqual([grade])
    expect(addTarget([grade], grade)).toEqual([grade])
    expect(addTarget([grade], course)).toEqual([grade, course])
    expect(targetsForNewBranch([grade, course, student])).toEqual([grade])
  })

  test("local input values round trip and an impossible one is null", () => {
    expect(toLocalInput("2026-11-16T18:30:00.000Z", tz)).toBe("2026-11-17T00:00")
    expect(fromLocalInput("2026-11-17T00:00", tz)).toBe("2026-11-16T18:30:00.000Z")
    expect(fromLocalInput("2026-02-30T10:00", tz)).toBeNull()
    expect(toLocalInput(null, tz)).toBe("")
  })

  test("the list asks only for the filters in use, by page", () => {
    expect(listQuery({ ...emptyFilters, page: 0 })).toBe("limit=8&offset=0")
    expect(listQuery({ search: " fees ", state: "expired", branch: "global", audience: "all", page: 2 })).toBe("search=fees&state=expired&branch=global&audience=all&limit=8&offset=16")
    expect(hasFilters(emptyFilters)).toBe(false)
    expect(hasFilters({ ...emptyFilters, audience: "all" })).toBe(true)
    expect([audienceSummary([]), audienceSummary([grade]), audienceSummary([grade, course])]).toEqual(["No audience", "Grade 1", "Grade 1 +1 more"])
  })
})

describe("audience limit", () => {
  const targets = Array.from({ length: MAX_TARGETS }, (_, i) => ({ type: "student" as const, id: String(i), label: String(i) }))
  const next = { type: "student" as const, id: "extra", label: "extra" }

  test("the 51st is not added, everyone still replaces them all, and too many are reported", () => {
    expect(addTarget(targets.slice(1), next)).toHaveLength(MAX_TARGETS)
    expect(addTarget(targets, next)).toBe(targets)
    expect(addTarget(targets, { type: "all", id: null, label: "Everyone" })).toHaveLength(1)
    const draft = { ...emptyDraft, title: "t", body: "b" }
    expect(validateNew({ ...draft, targets }, "Asia/Colombo", new Date()).errors).toBeNull()
    expect(validateNew({ ...draft, targets: [...targets, next] }, "Asia/Colombo", new Date()).errors?.targets).toBe("Choose at most 50 audiences.")
  })
})
