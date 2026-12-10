import { describe, expect, test } from "bun:test"

import { isValidTimeZone, msUntilNextDay, todayIn } from "./organization-day"

describe("todayIn", () => {
  test("the date is read in the organization's zone, not the browser's", () => {
    // 20:00 UTC on 1 March is already 2 March in Colombo (+05:30) and Dubai (+04:00), still 1 March in UTC and New York.
    const at = new Date("2027-03-01T20:00:00Z")
    expect(todayIn("Asia/Colombo", at)).toBe("2027-03-02")
    expect(todayIn("Asia/Dubai", at)).toBe("2027-03-02")
    expect(todayIn("UTC", at)).toBe("2027-03-01")
    expect(todayIn("America/New_York", at)).toBe("2027-03-01")
  })
  test("the day turns over exactly at the zone's midnight", () => {
    expect(todayIn("Asia/Colombo", new Date("2027-03-01T18:29:59Z"))).toBe("2027-03-01")
    expect(todayIn("Asia/Colombo", new Date("2027-03-01T18:30:00Z"))).toBe("2027-03-02")
    expect(todayIn("UTC", new Date("2027-03-01T23:59:59Z"))).toBe("2027-03-01")
    expect(todayIn("UTC", new Date("2027-03-02T00:00:00Z"))).toBe("2027-03-02")
  })
  test("midnight reads as the new day, never as hour 24 of the old one", () => {
    expect(todayIn("UTC", new Date("2027-12-31T00:00:00Z"))).toBe("2027-12-31")
  })
})

describe("isValidTimeZone", () => {
  test("a known zone is valid; a made-up or empty one is not", () => {
    expect(isValidTimeZone("Asia/Colombo")).toBe(true)
    expect(isValidTimeZone("UTC")).toBe(true)
    expect(isValidTimeZone("Mars/Olympus")).toBe(false)
    expect(isValidTimeZone("")).toBe(false)
  })
})

describe("msUntilNextDay", () => {
  test("counts to the zone's midnight when it is within the hour", () => {
    // 23:30:00 UTC: 30 minutes (plus the 50 ms margin) to midnight.
    expect(msUntilNextDay("UTC", new Date("2027-03-01T23:30:00Z"))).toBe(30 * 60_000 + 50)
    // The same instant in Colombo is 05:00 the next morning: far from midnight, so capped at an hour.
    expect(msUntilNextDay("Asia/Colombo", new Date("2027-03-01T23:30:00Z"))).toBe(3_600_000)
  })
  test("one second before midnight waits one second", () => {
    expect(msUntilNextDay("Asia/Colombo", new Date("2027-03-01T18:29:59Z"))).toBe(1_050)
  })
})
