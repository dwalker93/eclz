import { describe, expect, test } from "bun:test"

import { badgeText, dashboardQuery, dayText, monthText, nothingToShow, periodLabel, timeRange, trendTotal } from "./dashboard-view"
import type { Dashboard } from "./types"

const empty = { students: null, courses: null, sessions: null, pending: null, overdue: null, recent: null, trend: null } as Dashboard

describe("dashboard view", () => {
  test("the query names a branch only when one is chosen", () => {
    expect(dashboardQuery("30d", "all")).toBe("period=30d")
    expect(dashboardQuery("month", "abc")).toBe("period=month&branchId=abc")
    expect(periodLabel("month")).toBe("This month")
  })

  test("days, months and times are written as stored", () => {
    expect(dayText("2027-03-01")).toBe("1 Mar 2027")
    expect(monthText("2027-01")).toBe("Jan")
    expect(timeRange("08:00:00", "10:30:00")).toBe("08:00–10:30")
  })

  test("money adds up without rounding drift", () => {
    expect(trendTotal([{ month: "a", collected: "0.10" }, { month: "b", collected: "0.20" }, { month: "c", collected: "1000000.05" }])).toBe("1000000.35")
  })

  test("nothing to show only when every panel is withheld", () => {
    expect(nothingToShow(empty)).toBe(true)
    for (const key of ["students", "courses", "sessions", "pending", "overdue", "recent", "trend"] as const) {
      expect(nothingToShow({ ...empty, [key]: {} })).toBe(false)
    }
  })

  test("a menu count is shown only when there is something to show", () => {
    expect([badgeText(null), badgeText(undefined), badgeText(0), badgeText(1), badgeText(99), badgeText(100)]).toEqual([null, null, null, "1", "99", "99+"])
  })
})
