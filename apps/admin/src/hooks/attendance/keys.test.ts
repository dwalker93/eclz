import { describe, expect, test } from "bun:test"

import { timetableKeys } from "../timetable/keys"
import { attendanceKeys, attendanceRefreshKeys } from "./keys"

describe("attendanceRefreshKeys", () => {
  test("a change to a session reaches the attendance screen and the timetable's sessions", () => {
    const keys = attendanceRefreshKeys()
    expect(keys).toContainEqual(attendanceKeys.all)
    expect(keys).toContainEqual(timetableKeys.all)
    expect(keys).toHaveLength(2)
  })
  test("the timetable's lists sit under the key that is refreshed", () => {
    const root = attendanceRefreshKeys()[1]
    for (const key of [timetableKeys.slots(), timetableKeys.sessions("upcoming"), timetableKeys.sessions("past")]) expect(key.slice(0, root.length)).toEqual([...root])
  })
})
