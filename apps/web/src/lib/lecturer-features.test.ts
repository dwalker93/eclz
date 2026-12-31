import { describe, expect, test } from "bun:test"

import { menuFor, switchedOff } from "./lecturer-features"
import { lecturerNav } from "./lecturer-navigation"

const titles = (nav: typeof lecturerNav) => nav.flatMap((g) => g.items.map((i) => i.title))
const all = titles(lecturerNav)
const exams = ["Exams", "Question Bank", "Results"]

describe("lecturer menu and the feature switches", () => {
  test("everything on shows the whole menu", () => {
    expect(titles(menuFor(lecturerNav, { onlineExams: true, commissions: true }, false))).toEqual(all)
  })

  test("a switched-off feature takes its pages, and a group left empty goes too", () => {
    const noExams = menuFor(lecturerNav, { onlineExams: false, commissions: true }, false)
    expect(titles(noExams)).toEqual(all.filter((t) => !exams.includes(t)))
    expect(noExams.map((g) => g.label)).not.toContain("Assessment")
    const noPay = menuFor(lecturerNav, { onlineExams: true, commissions: false }, false)
    expect(titles(noPay)).toEqual(all.filter((t) => t !== "My Earnings"))
    expect(noPay.map((g) => g.label)).not.toContain("Earnings")
  })

  test("not yet known hides what depends on a switch; unreadable shows it", () => {
    expect(titles(menuFor(lecturerNav, undefined, false))).toEqual(all.filter((t) => !exams.includes(t) && t !== "My Earnings"))
    expect(titles(menuFor(lecturerNav, undefined, true))).toEqual(all)
  })

  test("a page is called unavailable only when its switch is known to be off", () => {
    const off = { onlineExams: false, commissions: false }
    for (const page of ["exams", "questions", "results", "earnings"]) expect(switchedOff(`/portal/lecturer/${page}`, off)).toBe(true)
    expect(switchedOff("/portal/lecturer/courses", off)).toBe(false)
    expect(switchedOff("/portal/lecturer/earnings", undefined)).toBe(false)
    expect(switchedOff("/portal/lecturer/earnings", { onlineExams: false, commissions: true })).toBe(false)
  })
})
