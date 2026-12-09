import { describe, expect, test } from "bun:test"

import {
  className,
  fitName,
  emptyClassForm,
  minutesOf,
  parseClassForm,
} from "./class-form"
import type { ClassFormState } from "./class-form"

const SAT = { weekday: "6", startsAt: "08:00", endsAt: "10:00", room: "" }
/** The form with one shared slot switched on, so most tests need not fill every row. */
const filled = (o: Partial<ClassFormState> = {}): ClassFormState => ({
  ...emptyClassForm(["g2", "g3"], "b1"),
  subjectId: "s1",
  termId: "t1",
  sameForAll: true,
  ...SAT,
  ...o,
})
const pick = (
  f: ClassFormState,
  id: string,
  amount: string,
  capacity = "",
  slot: Partial<typeof SAT> = {}
): ClassFormState => ({
  ...f,
  grades: f.grades.map((g) =>
    g.gradeLevelId === id
      ? { ...g, selected: true, amount, capacity, ...slot }
      : g
  ),
})

describe("class setup form", () => {
  test("sends only the chosen grades, each with its own price and capacity, and leaves blank optional text out", () => {
    const f = pick(pick(filled(), "g3", "1,200", "25"), "g2", " 1000 ")
    const r = parseClassForm(f)
    expect(r).toEqual({
      ok: true,
      input: {
        branchId: "b1",
        subjectId: "s1",
        termId: "t1",
        deliveryMode: "physical",
        status: "draft",
        frequency: "monthly",
        grades: [
          {
            gradeLevelId: "g2",
            amount: "1000.00",
            capacity: null,
            slot: { weekday: 6, startsAt: "08:00", endsAt: "10:00" },
          },
          {
            gradeLevelId: "g3",
            amount: "1200.00",
            capacity: 25,
            slot: { weekday: 6, startsAt: "08:00", endsAt: "10:00" },
          },
        ],
        lecturerId: null,
      },
    })
  })

  test("tidies the names, keeps the batch label trimmed, sends the room, fee name, teacher and status", () => {
    const f = pick(
      filled({
        groupName: "  My   group ",
        batchLabel: " Evening ",
        feeName: " Term   fee ",
        room: " Hall   A ",
        lecturerId: "l1",
        status: "active",
        frequency: "per_term",
      }),
      "g2",
      "5"
    )
    const r = parseClassForm(f)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.input.groupName).toBe("My group")
      expect(r.input.batchLabel).toBe("Evening")
      expect(r.input.feeName).toBe("Term fee")
      expect(r.input.grades[0]!.slot.room).toBe("Hall A")
      expect([r.input.lecturerId, r.input.status, r.input.frequency]).toEqual([
        "l1",
        "active",
        "per_term",
      ])
    }
  })

  test("asks for the branch, subject, term, a grade, the day and both times", () => {
    const r = parseClassForm({ ...emptyClassForm(["g2"]), sameForAll: true })
    expect(r.ok).toBe(false)
    if (!r.ok)
      expect(Object.keys(r.errors).sort()).toEqual([
        "branchId",
        "endsAt",
        "grades",
        "startsAt",
        "subjectId",
        "termId",
        "weekday",
      ])
    // Without a shared slot the day and times belong to the chosen rows, so none are asked for until a grade is chosen.
    const own = parseClassForm(emptyClassForm(["g2"]))
    expect(own.ok).toBe(false)
    if (!own.ok)
      expect(Object.keys(own.errors).sort()).toEqual([
        "branchId",
        "grades",
        "subjectId",
        "termId",
      ])
  })

  test("each grade can have its own day, times and room", () => {
    const f = filled({
      sameForAll: false,
      weekday: "",
      startsAt: "",
      endsAt: "",
    })
    const r = parseClassForm(
      pick(
        pick(f, "g2", "1000", "", {
          weekday: "2",
          startsAt: "16:00",
          endsAt: "18:00",
          room: " Lab  1 ",
        }),
        "g3",
        "1200",
        "",
        { weekday: "5", startsAt: "09:30", endsAt: "11:00" }
      )
    )
    expect(r.ok && r.input.grades).toEqual([
      {
        gradeLevelId: "g2",
        amount: "1000.00",
        capacity: null,
        slot: { weekday: 2, startsAt: "16:00", endsAt: "18:00", room: "Lab 1" },
      },
      {
        gradeLevelId: "g3",
        amount: "1200.00",
        capacity: null,
        slot: { weekday: 5, startsAt: "09:30", endsAt: "11:00" },
      },
    ])
  })

  test("the shared slot overrides every row's own, and its errors are not reported against the rows", () => {
    const own = {
      weekday: "1",
      startsAt: "07:00",
      endsAt: "08:00",
      room: "Own",
    }
    const r = parseClassForm(
      pick(
        pick(filled({ room: "Hall A" }), "g2", "1", "", own),
        "g3",
        "1",
        "",
        own
      )
    )
    expect(r.ok && r.input.grades.map((g) => g.slot)).toEqual([
      { weekday: 6, startsAt: "08:00", endsAt: "10:00", room: "Hall A" },
      { weekday: 6, startsAt: "08:00", endsAt: "10:00", room: "Hall A" },
    ])
    const bad = parseClassForm(
      pick(filled({ weekday: "" }), "g2", "1", "", own)
    )
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.errors.weekday).toBeTruthy()
      expect(bad.errors.rows).toBeUndefined()
    }
  })

  test("without a shared slot every chosen row needs its own, and an unchosen row's slot is ignored", () => {
    const f = filled({
      sameForAll: false,
      weekday: "",
      startsAt: "",
      endsAt: "",
    })
    const r = parseClassForm(
      pick(
        pick(f, "g2", "1", "", {
          weekday: "2",
          startsAt: "16:00",
          endsAt: "18:00",
        }),
        "g3",
        "1"
      )
    )
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(Object.keys(r.errors.rows ?? {})).toEqual(["g3"])
      expect(Object.keys(r.errors.rows!.g3!).sort()).toEqual([
        "endsAt",
        "startsAt",
        "weekday",
      ])
      expect(r.errors.weekday).toBeUndefined()
    }
    const ignored = {
      ...f,
      grades: f.grades.map((g) =>
        g.gradeLevelId === "g3" ? { ...g, weekday: "9", startsAt: "junk" } : g
      ),
    }
    expect(
      parseClassForm(
        pick(ignored, "g2", "1", "", {
          weekday: "2",
          startsAt: "16:00",
          endsAt: "18:00",
        })
      ).ok
    ).toBe(true)
  })

  test("a row's own slot is checked like the shared one: times, order, weekday and room", () => {
    const f = filled({
      sameForAll: false,
      weekday: "",
      startsAt: "",
      endsAt: "",
    })
    const ok = (slot: Partial<typeof SAT>) =>
      parseClassForm(pick(f, "g2", "1", "", { ...SAT, ...slot })).ok
    expect(ok({})).toBe(true)
    for (const slot of [
      { weekday: "0" },
      { weekday: "8" },
      { startsAt: "8:00" },
      { endsAt: "24:00" },
      { startsAt: "10:00", endsAt: "10:00" },
      { room: "r".repeat(61) },
    ])
      expect(ok(slot)).toBe(false)
  })

  test("a chosen grade needs its own price; an unchosen one is ignored whatever it holds", () => {
    const ignored = {
      ...filled(),
      grades: filled().grades.map((g) =>
        g.gradeLevelId === "g3" ? { ...g, amount: "junk", capacity: "x" } : g
      ),
    }
    expect(parseClassForm(pick(ignored, "g2", "100")).ok).toBe(true)
    for (const amount of [
      "",
      "0",
      "0.00",
      "-5",
      "abc",
      "1.234",
      "100000000000",
    ]) {
      const r = parseClassForm(pick(filled(), "g2", amount))
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.errors.rows?.g2?.amount).toBeTruthy()
    }
    for (const capacity of ["0", "-1", "1.5", "abc", "100001"]) {
      const r = parseClassForm(pick(filled(), "g2", "10", capacity))
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.errors.rows?.g2?.capacity).toBeTruthy()
    }
  })

  test("one bad grade row does not hide the good one's errors, and the other rows stay untouched", () => {
    const r = parseClassForm(pick(pick(filled(), "g2", ""), "g3", "10", "0"))
    expect(r.ok).toBe(false)
    if (!r.ok)
      expect(Object.keys(r.errors.rows ?? {}).sort()).toEqual(["g2", "g3"])
  })

  test("more than twenty grades is refused", () => {
    const ids = Array.from({ length: 21 }, (_, i) => `g${i}`)
    let f = filled({ grades: [] })
    f = {
      ...f,
      grades: ids.map((id) => ({
        gradeLevelId: id,
        selected: true,
        amount: "1",
        capacity: "",
        ...SAT,
      })),
    }
    const r = parseClassForm(f)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.grades).toBeTruthy()
  })

  test("the times: HH:MM on a 24-hour clock, and the end after the start", () => {
    const bad = (startsAt: string, endsAt: string) =>
      parseClassForm(pick(filled({ startsAt, endsAt }), "g2", "1")).ok
    expect(bad("08:00", "10:00")).toBe(true)
    expect(bad("00:00", "23:59")).toBe(true)
    expect(bad("8:00", "10:00")).toBe(false)
    expect(bad("08:00", "24:00")).toBe(false)
    expect(bad("08:60", "10:00")).toBe(false)
    expect(bad("10:00", "10:00")).toBe(false)
    expect(bad("10:00", "08:00")).toBe(false)
    expect(minutesOf("08:30")).toBe(510)
    expect(minutesOf("nope")).toBeUndefined()
  })

  test("the weekday is 1 to 7, and long names are refused", () => {
    const ok = (o: Partial<ClassFormState>) =>
      parseClassForm(pick(filled(o), "g2", "1")).ok
    expect(ok({ weekday: "1" })).toBe(true)
    expect(ok({ weekday: "7" })).toBe(true)
    for (const weekday of ["", "0", "8", "x", "2.5"])
      expect(ok({ weekday })).toBe(false)
    expect(ok({ groupName: "g".repeat(121) })).toBe(false)
    expect(ok({ groupName: "g".repeat(120) })).toBe(true)
    expect(ok({ batchLabel: "b".repeat(51) })).toBe(false)
    expect(ok({ feeName: "f".repeat(121) })).toBe(false)
    expect(ok({ room: "r".repeat(61) })).toBe(false)
  })

  test("previews a class name the way the server builds it", () => {
    expect(className("Grade 2", "Science", "Saturday")).toBe(
      "Grade 2 Science — Saturday"
    )
  })

  test("a long subject is shortened with an ellipsis, as on the server", () => {
    const n = className("Grade 2", "S".repeat(200), "Saturday")
    expect(n.length).toBe(120)
    expect(n.startsWith("Grade 2 SSS")).toBe(true)
    expect(n.endsWith("… — Saturday")).toBe(true)
  })

  test("long ends are shortened too, so the name always fits", () => {
    for (const [g, sub, w] of [
      ["G".repeat(150), "Science", "Saturday"],
      ["G".repeat(90), "S".repeat(90), "W".repeat(90)],
      ["Grade 2", "Science", "W".repeat(200)],
    ] as const) {
      const n = className(g, sub, w)
      expect(n.length).toBeLessThanOrEqual(120)
      expect(n.length).toBeGreaterThan(0)
    }
    expect(fitName("Grade 2 ", "Science", " — Saturday")).toBe(
      "Grade 2 Science — Saturday"
    )
  })
})
