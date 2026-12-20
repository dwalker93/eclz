import { describe, expect, test } from "bun:test"

import {
  addQuestion,
  emptyExamDraft,
  instantInZone,
  moveQuestion,
  pickedChanged,
  pickedProblem,
  questionsBody,
  removeQuestion,
  setMarks,
  totalText,
  validateExam,
} from "./exam-form"
import type { ExamDraft, PickedQuestion } from "./exam-form"

const online = (over: Partial<ExamDraft> = {}): ExamDraft => ({
  ...emptyExamDraft(),
  lecturerId: "l1",
  title: " Term test ",
  courseIds: ["c1"],
  opensDay: "2027-03-10",
  opensTime: "08:00",
  closesDay: "2027-03-10",
  closesTime: "12:00",
  maxAttempts: "2",
  ...over,
})
const paper = (over: Partial<ExamDraft> = {}): ExamDraft => ({ ...emptyExamDraft(), lecturerId: "l1", title: "Paper", mode: "paper", courseIds: ["c1"], examDate: "2027-03-20", maxMarks: "50", ...over })

describe("instantInZone", () => {
  test("reads a wall-clock time in the zone, east and west of UTC", () => {
    expect(instantInZone("2027-03-10", "08:00", "UTC")).toBe("2027-03-10T08:00:00.000Z")
    expect(instantInZone("2027-03-10", "08:00", "Asia/Colombo")).toBe("2027-03-10T02:30:00.000Z")
    expect(instantInZone("2027-01-15", "08:00", "America/New_York")).toBe("2027-01-15T13:00:00.000Z")
  })
  test("follows the zone's own clock change", () => {
    expect(instantInZone("2027-07-15", "08:00", "America/New_York")).toBe("2027-07-15T12:00:00.000Z")
  })
  test("a time just after a clock change still lands on the right instant", () => {
    expect(instantInZone("2027-03-14", "03:30", "America/New_York")).toBe("2027-03-14T07:30:00.000Z")
    expect(instantInZone("2027-11-07", "03:30", "America/New_York")).toBe("2027-11-07T08:30:00.000Z")
  })
  test("a time the clocks skip, a fake day, a bad time or an unknown zone give nothing", () => {
    expect(instantInZone("2027-03-14", "02:30", "America/New_York")).toBeNull()
    expect(instantInZone("2027-02-30", "08:00", "UTC")).toBeNull()
    expect(instantInZone("2027-03-10", "24:00", "UTC")).toBeNull()
    expect(instantInZone("2027-03-10", "8:00", "UTC")).toBeNull()
    expect(instantInZone("2027-03-10", "08:00", "Mars/Base")).toBeNull()
  })
})

describe("validateExam: online", () => {
  test("a good online exam becomes the request, with times as instants and the title trimmed", () => {
    const r = validateExam(online({ timeLimit: "45", shuffleQuestions: true, lockAnswers: true, attemptScoring: "latest", resultsVisibility: "immediate", weight: "20" }), "Asia/Colombo")
    expect(r.errors).toBeNull()
    expect(r.body).toEqual({
      lecturerId: "l1",
      title: "Term test",
      mode: "online_mcq",
      courseIds: ["c1"],
      weight: "20",
      resultsVisibility: "immediate",
      opensAt: "2027-03-10T02:30:00.000Z",
      closesAt: "2027-03-10T06:30:00.000Z",
      maxAttempts: 2,
      timeLimitMinutes: 45,
      attemptScoring: "latest",
      shuffleQuestions: true,
      lockAnswers: true,
    })
  })
  test("no time limit is left out, and an online exam sends no paper fields", () => {
    const body = validateExam(online(), "UTC").body!
    expect("timeLimitMinutes" in body).toBe(false)
    expect("examDate" in body || "maxMarks" in body).toBe(false)
  })
  test("closing at or before opening is refused", () => {
    expect(validateExam(online({ closesTime: "08:00" }), "UTC").errors?.closes).toBeDefined()
    expect(validateExam(online({ closesTime: "07:59" }), "UTC").errors?.closes).toBeDefined()
    expect(validateExam(online({ closesTime: "08:01" }), "UTC").errors).toBeNull()
  })
  test("missing or false times, attempts and limits are named", () => {
    expect(validateExam(online({ opensDay: "" }), "UTC").errors?.opens).toBeDefined()
    expect(validateExam(online({ closesTime: "" }), "UTC").errors?.closes).toBeDefined()
    for (const bad of ["", "0", "21", "1.5", "x"]) expect(validateExam(online({ maxAttempts: bad }), "UTC").errors?.maxAttempts).toBeDefined()
    for (const bad of ["0", "1441", "1.5", "x"]) expect(validateExam(online({ timeLimit: bad }), "UTC").errors?.timeLimit).toBeDefined()
    expect(validateExam(online({ timeLimit: "1440", maxAttempts: "20" }), "UTC").errors).toBeNull()
  })
  test("an unknown organization zone waits instead of guessing", () => {
    expect(validateExam(online(), null).errors?.opens).toContain("time zone")
  })
})

describe("validateExam: paper and the common fields", () => {
  test("a good paper exam becomes the request with no online settings", () => {
    const r = validateExam(paper({ maxMarks: " 50.5 " }), null)
    expect(r.body).toEqual({ lecturerId: "l1", title: "Paper", mode: "paper", courseIds: ["c1"], resultsVisibility: "after_release", examDate: "2027-03-20", maxMarks: "50.5" })
  })
  test("a paper exam needs a real day and positive total marks (zone not needed)", () => {
    expect(validateExam(paper({ examDate: "" }), null).errors?.examDate).toBeDefined()
    expect(validateExam(paper({ examDate: "2027-02-30" }), null).errors?.examDate).toBeDefined()
    for (const bad of ["", "0", "0.00", "-5", "1.234", "1234567", "x"]) expect(validateExam(paper({ maxMarks: bad }), null).errors?.maxMarks).toBeDefined()
  })
  test("lecturer, title and courses are needed, and a weight must be positive when given", () => {
    const r = validateExam(paper({ lecturerId: "", title: "  ", courseIds: [], weight: "0" }), null)
    expect(Object.keys(r.errors ?? {}).sort()).toEqual(["courseIds", "lecturerId", "title", "weight"])
    expect(validateExam(paper({ title: "x".repeat(201) }), null).errors?.title).toBeDefined()
    expect(validateExam(paper({ title: "x".repeat(200) }), null).errors).toBeNull()
    expect(validateExam(paper({ courseIds: Array.from({ length: 20 }, (_, i) => `c${i}`) }), null).errors).toBeNull()
    expect(validateExam(paper({ courseIds: Array.from({ length: 21 }, (_, i) => `c${i}`) }), null).errors?.courseIds).toBeDefined()
  })
  test("a weight is sent without the spaces around it", () => {
    expect(validateExam(paper({ weight: " 2.5 " }), null).body?.weight).toBe("2.5")
  })
  test("a course chosen twice is sent once", () => {
    expect(validateExam(paper({ courseIds: ["c1", "c1", "c2"] }), null).body?.courseIds).toEqual(["c1", "c2"])
  })
})

describe("the question picker", () => {
  const q = (id: string, marks = "2.00") => ({ id, body: `Q ${id}`, defaultMarks: marks })
  const base: PickedQuestion[] = [{ questionId: "a", body: "A", marks: "1" }, { questionId: "b", body: "B", marks: "2" }, { questionId: "c", body: "C", marks: "3" }]

  test("adding takes the question's own marks and puts it last; a repeat changes nothing", () => {
    const next = addQuestion(base, q("d", "4.50"))
    expect(next.at(-1)).toEqual({ questionId: "d", body: "Q d", marks: "4.50" })
    expect(addQuestion(next, q("d"))).toBe(next)
  })
  test("removing and moving keep the rest in order; the ends do not move further", () => {
    expect(removeQuestion(base, "b").map((p) => p.questionId)).toEqual(["a", "c"])
    expect(moveQuestion(base, "c", -1).map((p) => p.questionId)).toEqual(["a", "c", "b"])
    expect(moveQuestion(base, "a", 1).map((p) => p.questionId)).toEqual(["b", "a", "c"])
    expect(moveQuestion(base, "a", -1)).toBe(base)
    expect(moveQuestion(base, "c", 1)).toBe(base)
    expect(moveQuestion(base, "zzz", 1)).toBe(base)
  })
  test("marks change only the named question, and the total skips a box that is not valid yet", () => {
    expect(setMarks(base, "b", "5").map((p) => p.marks)).toEqual(["1", "5", "3"])
    expect(totalText(base)).toBe("6.00")
    expect(totalText(setMarks(base, "b", "x"))).toBe("4.00")
    expect(totalText([{ questionId: "a", body: "A", marks: "0.10" }, { questionId: "b", body: "B", marks: "0.20" }])).toBe("0.30")
    expect(totalText([])).toBe("0.00")
    expect(totalText([{ questionId: "a", body: "A", marks: "0.29" }])).toBe("0.29")
  })
  test("a list is not saved with marks of zero, a bad box, or too many questions", () => {
    expect(pickedProblem(base)).toBeNull()
    expect(pickedProblem(setMarks(base, "b", "0"))).toContain("Question 2")
    expect(pickedProblem(setMarks(base, "c", "1.234"))).toContain("Question 3")
    expect(pickedProblem(setMarks(base, "a", ""))).toContain("Question 1")
    expect(pickedProblem(Array.from({ length: 501 }, (_, i) => ({ questionId: `q${i}`, body: "", marks: "1" })))).toContain("500")
    expect(pickedProblem(Array.from({ length: 500 }, (_, i) => ({ questionId: `q${i}`, body: "", marks: "1" })))).toBeNull()
    expect(pickedProblem([])).toBeNull()
  })
  test("the request lists the questions in order with trimmed marks", () => {
    expect(questionsBody([{ questionId: "a", body: "A", marks: " 2 " }])).toEqual({ questions: [{ questionId: "a", marks: "2" }] })
  })
  test("changed compares the saved list with the one on screen, by order and by marks as numbers", () => {
    const saved = [{ questionId: "a", marks: "1.00" }, { questionId: "b", marks: "2.00" }]
    expect(pickedChanged(saved, [{ questionId: "a", body: "", marks: "1" }, { questionId: "b", body: "", marks: "2" }])).toBe(false)
    expect(pickedChanged(saved, [{ questionId: "b", body: "", marks: "2" }, { questionId: "a", body: "", marks: "1" }])).toBe(true)
    expect(pickedChanged(saved, [{ questionId: "a", body: "", marks: "1" }])).toBe(true)
    const same = [{ questionId: "a", marks: "2" }, { questionId: "b", marks: "2" }]
    expect(pickedChanged(same, [{ questionId: "b", body: "", marks: "2" }, { questionId: "a", body: "", marks: "2" }])).toBe(true)
    expect(pickedChanged(saved, [{ questionId: "a", body: "", marks: "1.5" }, { questionId: "b", body: "", marks: "2" }])).toBe(true)
  })
})
