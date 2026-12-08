import { describe, expect, test } from "bun:test"

import {
  emptyEnrollForm,
  parseDropReason,
  parseEnrollForm,
  type EnrollContext,
  type EnrollFormState,
} from "./enroll-form"

const ctx: EnrollContext = {
  studentId: "s1",
  needsIntake: false,
  feeNeedsChoice: false,
  isPackage: false,
}
const form = (o: Partial<EnrollFormState> = {}): EnrollFormState => ({
  ...emptyEnrollForm,
  courseId: "c1",
  ...o,
})

describe("parseEnrollForm", () => {
  test("a class with the default fee sends only the student and the class", () => {
    expect(parseEnrollForm(form(), ctx)).toEqual({
      ok: true,
      input: { studentId: "s1", courseId: "c1" },
    })
  })
  test("the course is required", () => {
    expect(parseEnrollForm(emptyEnrollForm, ctx)).toMatchObject({
      ok: false,
      errors: { courseId: "Choose the class or program." },
    })
  })
  test("a scheduled program needs its intake, a class never sends one", () => {
    expect(
      parseEnrollForm(form(), { ...ctx, needsIntake: true })
    ).toMatchObject({ ok: false, errors: { intakeId: "Choose the intake." } })
    expect(
      parseEnrollForm(form({ intakeId: "i1" }), { ...ctx, needsIntake: true })
    ).toEqual({
      ok: true,
      input: { studentId: "s1", courseId: "c1", intakeId: "i1" },
    })
    expect(parseEnrollForm(form({ intakeId: "stale" }), ctx)).toEqual({
      ok: true,
      input: { studentId: "s1", courseId: "c1" },
    })
  })
  test("a course with no default needs a chosen fee option", () => {
    expect(
      parseEnrollForm(form(), { ...ctx, feeNeedsChoice: true })
    ).toMatchObject({
      ok: false,
      errors: { feeStructureId: expect.any(String) },
    })
    expect(
      parseEnrollForm(form({ feeStructureId: "f1" }), {
        ...ctx,
        feeNeedsChoice: true,
      })
    ).toMatchObject({ ok: true, input: { feeStructureId: "f1" } })
  })
  test("a chosen fee option is sent even when a default exists", () => {
    expect(parseEnrollForm(form({ feeStructureId: "f2" }), ctx)).toMatchObject({
      ok: true,
      input: { feeStructureId: "f2" },
    })
  })
  test("installment plan and due days are for packages only", () => {
    const pkg = { ...ctx, isPackage: true }
    expect(
      parseEnrollForm(
        form({ installmentOptionId: "p1", dueAfterDays: "9" }),
        pkg
      )
    ).toEqual({
      ok: true,
      input: { studentId: "s1", courseId: "c1", installmentOptionId: "p1" },
    })
    expect(parseEnrollForm(form({ dueAfterDays: "14" }), pkg)).toMatchObject({
      ok: true,
      input: { dueAfterDays: 14 },
    })
    expect(parseEnrollForm(form({ dueAfterDays: "0" }), pkg)).toMatchObject({
      ok: true,
      input: { dueAfterDays: 0 },
    })
    expect(
      parseEnrollForm(
        form({ installmentOptionId: "p1", dueAfterDays: "14" }),
        ctx
      )
    ).toEqual({ ok: true, input: { studentId: "s1", courseId: "c1" } })
  })
  test("due days are whole days from 0 to 365", () => {
    const pkg = { ...ctx, isPackage: true }
    for (const v of ["-1", "366", "1.5", "x", "1e2"])
      expect(parseEnrollForm(form({ dueAfterDays: v }), pkg).ok).toBe(false)
    expect(parseEnrollForm(form({ dueAfterDays: "365" }), pkg).ok).toBe(true)
    expect(parseEnrollForm(form({ dueAfterDays: "  " }), pkg)).toEqual({
      ok: true,
      input: { studentId: "s1", courseId: "c1" },
    })
  })
  test("a preferred mode is sent when chosen", () => {
    expect(
      parseEnrollForm(form({ preferredMode: "online" }), ctx)
    ).toMatchObject({ ok: true, input: { preferredMode: "online" } })
  })
  test("a grade override needs a reason, tidied, up to 500 characters", () => {
    expect(parseEnrollForm(form({ override: true }), ctx)).toMatchObject({
      ok: false,
      errors: { overrideReason: expect.any(String) },
    })
    expect(
      parseEnrollForm(form({ override: true, overrideReason: "   " }), ctx).ok
    ).toBe(false)
    expect(
      parseEnrollForm(
        form({ override: true, overrideReason: "  Gifted   student " }),
        ctx
      )
    ).toMatchObject({
      ok: true,
      input: { gradeOverride: { reason: "Gifted student" } },
    })
    expect(
      parseEnrollForm(
        form({ override: true, overrideReason: "x".repeat(501) }),
        ctx
      ).ok
    ).toBe(false)
    expect(
      parseEnrollForm(
        form({ override: true, overrideReason: "x".repeat(500) }),
        ctx
      ).ok
    ).toBe(true)
    expect(
      parseEnrollForm(
        form({ override: false, overrideReason: "left over" }),
        ctx
      )
    ).toEqual({ ok: true, input: { studentId: "s1", courseId: "c1" } })
  })
})

describe("parseDropReason", () => {
  test("required, tidied, at most 500 characters", () => {
    expect(parseDropReason("")).toMatchObject({ ok: false })
    expect(parseDropReason("   ")).toMatchObject({ ok: false })
    expect(parseDropReason("  moved   away ")).toEqual({
      ok: true,
      reason: "moved away",
    })
    expect(parseDropReason("x".repeat(501))).toMatchObject({ ok: false })
    expect(parseDropReason("x".repeat(500))).toMatchObject({ ok: true })
  })
})
