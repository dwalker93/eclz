import { describe, expect, test } from "bun:test"

import {
  MAX_OPTIONS,
  addOption,
  draftChanged,
  draftFromDetail,
  emptyQuestionDraft,
  moveOption,
  removeOption,
  setCorrect,
  setOptionBody,
  validateQuestion,
} from "./bank-form"
import type { QuestionDraft } from "./bank-form"
import type { BankDetail } from "./types"

const good = (over: Partial<QuestionDraft> = {}): QuestionDraft => ({
  ...emptyQuestionDraft("l1"),
  body: " What is 2 + 2? ",
  options: [{ body: " 4 ", isCorrect: true }, { body: "5", isCorrect: false }],
  ...over,
})

describe("validateQuestion", () => {
  test("a good question becomes the request with trimmed text and marks, and the lecturer for staff", () => {
    const r = validateQuestion(good({ defaultMarks: " 2.5 ", explanation: "  because  " }), true)
    expect(r.errors).toBeNull()
    expect(r.body).toEqual({
      lecturerId: "l1",
      body: "What is 2 + 2?",
      defaultMarks: "2.5",
      options: [{ body: "4", isCorrect: true }, { body: "5", isCorrect: false }],
      explanation: "because",
    })
  })
  test("a lecturer's own session sends no lecturer, an empty explanation is left out", () => {
    const r = validateQuestion(good(), false)
    expect(r.body && "lecturerId" in r.body).toBe(false)
    expect(r.body && "explanation" in r.body).toBe(false)
    expect(r.body && "imageFileId" in r.body).toBe(false)
  })
  test("an image the question has is sent back so saving does not drop it", () => {
    expect(validateQuestion(good({ imageFileId: "img-1" }), false).body?.imageFileId).toBe("img-1")
  })
  test("staff must choose the lecturer", () => {
    expect(validateQuestion(good({ lecturerId: "" }), true).errors?.lecturerId).toBeDefined()
    expect(validateQuestion(good({ lecturerId: "" }), false).errors).toBeNull()
  })
  test("the question text is needed and limited", () => {
    expect(validateQuestion(good({ body: "   " }), false).errors?.body).toBeDefined()
    expect(validateQuestion(good({ body: "x".repeat(2001) }), false).errors?.body).toBeDefined()
    expect(validateQuestion(good({ body: "x".repeat(2000) }), false).errors).toBeNull()
  })
  test("marks must be positive with at most two decimals", () => {
    for (const bad of ["", "0", "0.00", "-1", "1.234", "1234567", "x"]) expect(validateQuestion(good({ defaultMarks: bad }), false).errors?.defaultMarks).toBeDefined()
    for (const ok of ["1", "0.5", "0.01", "12.25", "999999"]) expect(validateQuestion(good({ defaultMarks: ok }), false).errors).toBeNull()
  })
  test("the explanation is limited", () => {
    expect(validateQuestion(good({ explanation: "x".repeat(2001) }), false).errors?.explanation).toBeDefined()
    expect(validateQuestion(good({ explanation: "x".repeat(2000) }), false).errors).toBeNull()
  })
  test("2 to 26 options, each with text within 500 characters", () => {
    expect(validateQuestion(good({ options: [{ body: "only", isCorrect: true }] }), false).errors?.options).toBeDefined()
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ body: `o${i}`, isCorrect: i === 0 }))
    expect(validateQuestion(good({ options: many(26) }), false).errors).toBeNull()
    expect(validateQuestion(good({ options: many(27) }), false).errors?.options).toBeDefined()
    const r = validateQuestion(good({ options: [{ body: " ", isCorrect: true }, { body: "x".repeat(501), isCorrect: false }, { body: "ok", isCorrect: false }] }), false)
    expect(Object.keys(r.errors?.optionBodies ?? {})).toEqual(["0", "1"])
    expect(validateQuestion(good({ options: [{ body: "x".repeat(500), isCorrect: true }, { body: "y", isCorrect: false }] }), false).errors).toBeNull()
  })
  test("exactly one option must be right", () => {
    const none = [{ body: "a", isCorrect: false }, { body: "b", isCorrect: false }]
    const two = [{ body: "a", isCorrect: true }, { body: "b", isCorrect: true }]
    expect(validateQuestion(good({ options: none }), false).errors?.options).toContain("exactly one")
    expect(validateQuestion(good({ options: two }), false).errors?.options).toContain("exactly one")
  })
  test("every wrong field is named at once", () => {
    const r = validateQuestion(good({ lecturerId: "", body: "", defaultMarks: "0", options: [{ body: "", isCorrect: false }] }), true)
    expect(Object.keys(r.errors ?? {}).sort()).toEqual(["body", "defaultMarks", "lecturerId", "optionBodies", "options"])
  })
})

describe("option editing", () => {
  const base = [{ body: "a", isCorrect: true }, { body: "b", isCorrect: false }, { body: "c", isCorrect: false }]
  test("adding puts an empty option last, up to the maximum", () => {
    expect(addOption(base).at(-1)).toEqual({ body: "", isCorrect: false })
    const full = Array.from({ length: MAX_OPTIONS }, () => ({ body: "x", isCorrect: false }))
    expect(addOption(full)).toBe(full)
    expect(addOption(full.slice(0, MAX_OPTIONS - 1))).toHaveLength(MAX_OPTIONS)
  })
  test("removing keeps the rest in order, never below two, and a removed right answer leaves none marked", () => {
    expect(removeOption(base, 1).map((o) => o.body)).toEqual(["a", "c"])
    expect(removeOption(base, 0).some((o) => o.isCorrect)).toBe(false)
    const two = base.slice(0, 2)
    expect(removeOption(two, 0)).toBe(two)
    expect(removeOption(base, 9)).toBe(base)
    expect(removeOption(base, -1)).toBe(base)
  })
  test("marking one right clears the others", () => {
    expect(setCorrect(base, 2).map((o) => o.isCorrect)).toEqual([false, false, true])
  })
  test("text changes only the named option", () => {
    expect(setOptionBody(base, 1, "B!").map((o) => o.body)).toEqual(["a", "B!", "c"])
  })
  test("moving swaps with a neighbour; the ends do not move further", () => {
    expect(moveOption(base, 2, -1).map((o) => o.body)).toEqual(["a", "c", "b"])
    expect(moveOption(base, 0, 1).map((o) => o.body)).toEqual(["b", "a", "c"])
    expect(moveOption(base, 0, -1)).toBe(base)
    expect(moveOption(base, 2, 1)).toBe(base)
    expect(moveOption(base, 7, -1)).toBe(base)
  })
})

describe("editing a saved question", () => {
  const detail: BankDetail = {
    question: {
      id: "q1",
      lecturerId: "l9",
      lecturerName: "Mr Silva",
      body: "Capital of France?",
      imageFileId: "img-1",
      explanation: null,
      defaultMarks: "2.00",
      createdAt: "2027-03-01T00:00:00Z",
      options: [{ key: "A", body: "Paris", isCorrect: true }, { key: "B", body: "Rome", isCorrect: false }],
    },
    exams: [],
  }
  test("the dialog starts from the saved values, keeping the image", () => {
    const d = draftFromDetail(detail)
    expect(d).toEqual({
      lecturerId: "l9",
      body: "Capital of France?",
      explanation: "",
      defaultMarks: "2.00",
      options: [{ body: "Paris", isCorrect: true }, { body: "Rome", isCorrect: false }],
      imageFileId: "img-1",
      image: null,
    })
    expect(validateQuestion(d, false).body?.imageFileId).toBe("img-1")
  })
  test("a saved explanation is the dialog's starting explanation", () => {
    const withExplanation = { ...detail, question: { ...detail.question, explanation: "Paris is the capital." } }
    expect(draftFromDetail(withExplanation).explanation).toBe("Paris is the capital.")
  })
  test("changed notices text, the right answer, option count and marks as a number, and nothing else", () => {
    const start = draftFromDetail(detail)
    expect(draftChanged(start, { ...start })).toBe(false)
    expect(draftChanged(start, { ...start, defaultMarks: "2" })).toBe(false)
    expect(draftChanged(start, { ...start, defaultMarks: "3" })).toBe(true)
    expect(draftChanged(start, { ...start, body: "Capital?" })).toBe(true)
    expect(draftChanged(start, { ...start, explanation: "x" })).toBe(true)
    expect(draftChanged(start, { ...start, lecturerId: "l1" })).toBe(true)
    expect(draftChanged(start, { ...start, options: setCorrect(start.options, 1) })).toBe(true)
    expect(draftChanged(start, { ...start, options: setOptionBody(start.options, 0, "Lyon") })).toBe(true)
    expect(draftChanged(start, { ...start, options: addOption(start.options) })).toBe(true)
  })
})

describe("a question's image", () => {
  const png = new File(["x"], "a.png", { type: "image/png" })

  test("only a picture is taken, and choosing one is a change", () => {
    expect(validateQuestion(good({ image: png }), false).errors).toBeNull()
    expect(validateQuestion(good({ image: new File(["x"], "a.pdf", { type: "application/pdf" }) }), false).errors?.image).toBeDefined()
    expect(draftChanged(good(), good({ image: png }))).toBe(true)
    expect(draftChanged(good(), good())).toBe(false)
  })
})
