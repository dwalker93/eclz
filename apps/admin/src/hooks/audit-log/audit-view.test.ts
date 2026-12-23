import { describe, expect, test } from "bun:test"

import { actorOptions, emptyFilters, entityTypeLabel, fieldCount, hasFilters, listQuery, presetRange, shortId, summaryOf, truncateValue } from "./audit-view"

const facets = { actors: [{ id: "u1", name: "Sam" }], actions: [], entityTypes: ["payment", "user"], total: 5, system: 2, timezone: "Asia/Colombo", today: "2027-03-01" }

describe("listQuery", () => {
  test("sends only the filters in use, with the page as an offset", () => {
    expect(listQuery({ ...emptyFilters, page: 0 })).toBe("limit=10&offset=0")
    const q = new URLSearchParams(listQuery({ search: " pay ", actor: "system", action: "role.create", entityType: "role", from: "2027-03-01", to: "2027-03-02", page: 2 }))
    expect(Object.fromEntries(q)).toEqual({ q: "pay", actor: "system", action: "role.create", entityType: "role", from: "2027-03-01", to: "2027-03-02", limit: "10", offset: "20" })
  })

  test("a half-typed date is not sent", () => {
    expect(listQuery({ ...emptyFilters, from: "0002-03-01", to: "0202-03-01", page: 0 })).toBe("limit=10&offset=0")
  })
})

describe("the screen's helpers", () => {
  test("presets count back from the organization's today, across a month end", () => {
    expect(presetRange("today", "2027-03-01")).toEqual({ from: "2027-03-01", to: "2027-03-01" })
    expect(presetRange("7d", "2027-03-01")).toEqual({ from: "2027-02-23", to: "2027-03-01" })
    expect(presetRange("30d", "2027-03-01")).toEqual({ from: "2027-01-31", to: "2027-03-01" })
    expect(presetRange("all", "2027-03-01")).toEqual({ from: "", to: "" })
  })

  test("any changed filter counts as filtering", () => {
    expect(hasFilters(emptyFilters)).toBe(false)
    for (const key of Object.keys(emptyFilters)) expect(hasFilters({ ...emptyFilters, [key]: "x" })).toBe(true)
  })

  test("the system is offered and counted as an actor only when it made entries", () => {
    expect(actorOptions(facets).map((o) => o.value)).toEqual(["all", "system", "u1"])
    expect(actorOptions({ ...facets, system: 0 }).map((o) => o.value)).toEqual(["all", "u1"])
    expect(actorOptions(undefined).map((o) => o.value)).toEqual(["all"])
    expect(summaryOf(facets)).toEqual({ total: 5, system: 2, byPeople: 3, actors: 2, entityTypes: 2 })
    expect(summaryOf({ ...facets, system: 0 }).actors).toBe(1)
  })

  test("labels, ids, field counts and long values", () => {
    expect(entityTypeLabel("fee_rate")).toBe("Fee rate")
    expect([shortId("12345678-aaaa"), shortId(null)]).toEqual(["12345678", "—"])
    expect([fieldCount({ a: 1, b: 2 }), fieldCount([1]), fieldCount(null), fieldCount("x")]).toEqual([2, 0, 0, 0])
    expect([truncateValue("abcdef", 4), truncateValue("abcd", 4)]).toEqual(["abc…", "abcd"])
  })
})
