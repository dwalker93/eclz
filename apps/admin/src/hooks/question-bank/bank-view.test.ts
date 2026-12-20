import { describe, expect, test } from "bun:test"

import { BANK_PAGE_SIZE, bankListQuery, correctKey, hasActiveFilters, preview, usedText } from "./bank-view"

describe("bankListQuery", () => {
  test("a plain page asks for the first rows only", () => {
    const qs = bankListQuery({ page: 0, search: "", lecturerId: "all" })
    expect(Object.fromEntries(qs)).toEqual({ limit: String(BANK_PAGE_SIZE), offset: "0" })
  })
  test("pages move the offset, and a negative page is the first", () => {
    expect(bankListQuery({ page: 3, search: "", lecturerId: "" }).get("offset")).toBe("60")
    expect(bankListQuery({ page: -2, search: "", lecturerId: "" }).get("offset")).toBe("0")
  })
  test("search is trimmed and cut at 100 characters, the lecturer is sent when chosen", () => {
    const qs = bankListQuery({ page: 0, search: `  ${"x".repeat(150)}  `, lecturerId: "lec-1" })
    expect(qs.get("q")).toBe("x".repeat(100))
    expect(qs.get("lecturerId")).toBe("lec-1")
    expect(bankListQuery({ page: 0, search: "   ", lecturerId: "all" }).has("q")).toBe(false)
  })
})

describe("hasActiveFilters", () => {
  test("a search or a chosen lecturer narrows the list, nothing else does", () => {
    expect(hasActiveFilters({ search: "", lecturerId: "all" })).toBe(false)
    expect(hasActiveFilters({ search: "", lecturerId: "" })).toBe(false)
    expect(hasActiveFilters({ search: "  ", lecturerId: "all" })).toBe(false)
    expect(hasActiveFilters({ search: "a", lecturerId: "all" })).toBe(true)
    expect(hasActiveFilters({ search: "", lecturerId: "lec-1" })).toBe(true)
  })
})

describe("usedText", () => {
  test("says how many exams hold the question", () => {
    expect(usedText(0)).toBe("Not used")
    expect(usedText(-1)).toBe("Not used")
    expect(usedText(1)).toBe("Used in 1 exam")
    expect(usedText(3)).toBe("Used in 3 exams")
  })
})

describe("preview", () => {
  test("short text stays as it is, with whitespace collapsed", () => {
    expect(preview("What  is\n 2 + 2?")).toBe("What is 2 + 2?")
  })
  test("long text is cut on a word with an ellipsis", () => {
    const text = "word ".repeat(40)
    const out = preview(text, 50)
    expect(out.endsWith("…")).toBe(true)
    expect(out.length).toBeLessThanOrEqual(51)
    expect(out.slice(0, -1).endsWith(" ")).toBe(false)
  })
  test("a cut goes back to the last word when that is not far back, and stays mid-word when it is", () => {
    expect(preview(`${"x".repeat(40)} ${"y".repeat(40)}`, 50)).toBe(`${"x".repeat(40)}…`)
    expect(preview(`aaaa ${"y".repeat(60)}`, 50)).toBe(`aaaa ${"y".repeat(45)}…`)
  })
  test("one long word is cut where it stands", () => {
    expect(preview("x".repeat(200), 20)).toBe(`${"x".repeat(20)}…`)
  })
  test("text exactly at the limit is not cut", () => {
    expect(preview("x".repeat(20), 20)).toBe("x".repeat(20))
  })
})

describe("correctKey", () => {
  test("is the letter of the right option, or null", () => {
    expect(correctKey([{ key: "A", isCorrect: false }, { key: "B", isCorrect: true }])).toBe("B")
    expect(correctKey([{ key: "A", isCorrect: false }])).toBeNull()
  })
})
