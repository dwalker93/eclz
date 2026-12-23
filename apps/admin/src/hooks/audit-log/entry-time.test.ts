import { expect, test } from "bun:test"

import { entryTime } from "./audit-view"

test("a time waits for the organization's timezone rather than showing UTC", () => {
  expect(entryTime("2026-11-16T10:00:00Z", null)).toBe("…")
  expect(entryTime("2026-11-16T10:00:00Z", "Asia/Colombo")).toContain("15:30")
})
