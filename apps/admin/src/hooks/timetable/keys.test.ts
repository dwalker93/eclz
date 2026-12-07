import { describe, expect, test } from "bun:test"

import { timetableKeys } from "./keys"

describe("timetable query keys", () => {
  test("slots and both session lists sit under the root, so invalidating `all` reaches them", () => {
    for (const key of [
      timetableKeys.slots(),
      timetableKeys.sessions("upcoming"),
      timetableKeys.sessions("past"),
    ]) {
      expect(key.slice(0, timetableKeys.all.length)).toEqual([
        ...timetableKeys.all,
      ])
    }
  })
  test("upcoming and past are different queries", () => {
    expect(timetableKeys.sessions("upcoming")).not.toEqual(
      timetableKeys.sessions("past")
    )
  })
})
