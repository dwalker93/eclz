import { describe, expect, test } from "bun:test"

import { parseSlotEdit, parseSlotForm, slotFormFrom } from "./slot-form"
import type { SlotRow } from "./types"

const slot: SlotRow = {
  id: "s1",
  weekday: 2,
  startsAt: "09:00",
  endsAt: "10:30",
  room: "Lab 1",
  intake: null,
  branch: { id: "b1", name: "Main" },
  course: {
    id: "c1",
    name: "Science 9",
    kind: "class",
    status: "active",
    deliveryMode: "physical",
    subjectName: "Science",
    grades: [],
    lecturers: [],
  },
}
const valid = {
  courseId: "c1",
  intakeId: "",
  weekday: "2",
  startsAt: "09:00",
  endsAt: "10:30",
  room: "Lab 1",
}

describe("slotFormFrom", () => {
  test("an empty form for a new slot", () => {
    expect(slotFormFrom()).toEqual({
      courseId: "",
      intakeId: "",
      weekday: "",
      startsAt: "",
      endsAt: "",
      room: "",
    })
  })
  test("the values of a slot being edited", () => {
    expect(slotFormFrom(slot)).toEqual(valid)
    expect(
      slotFormFrom({ ...slot, room: null, intake: { id: "i1", name: "I" } })
    ).toMatchObject({ room: "", intakeId: "i1" })
  })
})

describe("parseSlotForm", () => {
  test("a good form becomes the request, with the room tidied and blank as null", () => {
    expect(parseSlotForm({ ...valid, room: "  Lab   2 " }, true)).toEqual({
      ok: true,
      input: {
        courseId: "c1",
        intakeId: null,
        weekday: 2,
        startsAt: "09:00",
        endsAt: "10:30",
        room: "Lab 2",
      },
    })
    expect(
      parseSlotForm({ ...valid, room: "  ", intakeId: "i1" }, true)
    ).toMatchObject({ ok: true, input: { room: null, intakeId: "i1" } })
  })
  test("an empty form names every missing field", () => {
    const r = parseSlotForm(slotFormFrom(), true)
    expect(r.ok).toBe(false)
    if (!r.ok)
      expect(Object.keys(r.errors).sort()).toEqual([
        "courseId",
        "endsAt",
        "startsAt",
        "weekday",
      ])
  })
  test("the class is not needed when editing", () => {
    expect(parseSlotForm({ ...valid, courseId: "" }, false).ok).toBe(true)
  })
  test("the day is 1 to 7", () => {
    for (const weekday of ["0", "8", "1.5", "x"])
      expect(parseSlotForm({ ...valid, weekday }, true).ok).toBe(false)
    for (const weekday of ["1", "7"])
      expect(parseSlotForm({ ...valid, weekday }, true).ok).toBe(true)
  })
  test("times are real and the end is after the start", () => {
    expect(parseSlotForm({ ...valid, startsAt: "25:00" }, true)).toMatchObject({
      ok: false,
      errors: { startsAt: "Enter a real time." },
    })
    expect(parseSlotForm({ ...valid, endsAt: "09:00" }, true)).toMatchObject({
      ok: false,
      errors: { endsAt: "The slot must end after it starts." },
    })
    expect(parseSlotForm({ ...valid, endsAt: "08:59" }, true).ok).toBe(false)
    expect(
      parseSlotForm({ ...valid, startsAt: "09:00", endsAt: "09:01" }, true).ok
    ).toBe(true)
  })
  test("a room is at most 60 characters after tidying", () => {
    expect(
      parseSlotForm({ ...valid, room: "x".repeat(61) }, true)
    ).toMatchObject({
      ok: false,
      errors: { room: "A room name is at most 60 characters." },
    })
    expect(parseSlotForm({ ...valid, room: "x".repeat(60) }, true).ok).toBe(
      true
    )
    expect(
      parseSlotForm(
        { ...valid, room: `${"x".repeat(30)}   ${"y".repeat(29)}` },
        true
      ).ok
    ).toBe(true)
  })
})

describe("parseSlotEdit", () => {
  test("nothing changed sends nothing", () => {
    expect(parseSlotEdit(slotFormFrom(slot), slot)).toEqual({
      ok: true,
      input: {},
    })
    expect(
      parseSlotEdit({ ...slotFormFrom(slot), room: " Lab  1 " }, slot)
    ).toEqual({ ok: true, input: {} })
  })
  test("only the changed fields", () => {
    expect(
      parseSlotEdit({ ...slotFormFrom(slot), weekday: "4" }, slot)
    ).toEqual({ ok: true, input: { weekday: 4 } })
    expect(
      parseSlotEdit(
        { ...slotFormFrom(slot), startsAt: "08:00", endsAt: "09:00" },
        slot
      )
    ).toEqual({ ok: true, input: { startsAt: "08:00", endsAt: "09:00" } })
    expect(parseSlotEdit({ ...slotFormFrom(slot), room: "" }, slot)).toEqual({
      ok: true,
      input: { room: null },
    })
    expect(
      parseSlotEdit({ ...slotFormFrom(slot), intakeId: "i1" }, slot)
    ).toEqual({ ok: true, input: { intakeId: "i1" } })
  })
  test("clearing the intake sends null", () => {
    const withIntake = { ...slot, intake: { id: "i1", name: "I" } }
    expect(
      parseSlotEdit({ ...slotFormFrom(withIntake), intakeId: "" }, withIntake)
    ).toEqual({ ok: true, input: { intakeId: null } })
  })
  test("a bad value is an error, not a request", () => {
    expect(
      parseSlotEdit({ ...slotFormFrom(slot), endsAt: "08:00" }, slot).ok
    ).toBe(false)
  })
})
