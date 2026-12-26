import { describe, expect, test } from "bun:test"

import { createBody, discardBody, paidBody, validateCreate, validatePaid } from "./payout-form"

const today = "2026-12-23"
const ok = { lecturerId: "l1", lastDay: today, firstDay: "" }

describe("creating", () => {
  test("accepts today and sends the day after it as the end", () => {
    expect(validateCreate(ok, today)).toEqual({})
    expect(createBody(ok)).toEqual({ lecturerId: "l1", periodEnd: "2026-12-24" })
    expect(createBody({ ...ok, lastDay: "2026-11-30", firstDay: "2026-11-01" })).toEqual({ lecturerId: "l1", periodEnd: "2026-12-01", periodStart: "2026-11-01" })
  })
  test("needs a lecturer and a real last day that is not after today", () => {
    expect(validateCreate({ ...ok, lecturerId: "" }, today).lecturerId).toBeDefined()
    for (const lastDay of ["", "2026-02-30", "2026-12-24", "tomorrow"]) expect([lastDay, validateCreate({ ...ok, lastDay }, today).lastDay !== undefined]).toEqual([lastDay, true])
  })
  test("a first day is optional, real and not after the last", () => {
    expect(validateCreate({ ...ok, firstDay: today }, today)).toEqual({})
    expect(validateCreate({ ...ok, firstDay: "2026-13-01" }, today).firstDay).toBeDefined()
    expect(validateCreate({ ...ok, lastDay: "2026-12-01", firstDay: "2026-12-02" }, today).firstDay).toBeDefined()
  })
})

describe("marking as paid", () => {
  test("needs a reference of at most 100 characters after trimming", () => {
    expect(validatePaid({ reference: `  ${"r".repeat(100)}  `, paidOn: today }, today)).toEqual({})
    expect(validatePaid({ reference: "   ", paidOn: today }, today).reference).toBeDefined()
    expect(validatePaid({ reference: "r".repeat(101), paidOn: today }, today).reference).toBeDefined()
  })
  test("needs a real day that has happened", () => {
    expect(validatePaid({ reference: "T1", paidOn: "2026-12-24" }, today).paidOn).toBeDefined()
    expect(validatePaid({ reference: "T1", paidOn: "" }, today).paidOn).toBeDefined()
    expect(paidBody({ reference: " T1 ", paidOn: today })).toEqual({ paymentReference: "T1", paidOn: today })
  })
})

test("discarding sends a reason only when there is one", () => {
  expect([discardBody("  "), discardBody(" wrong period ")]).toEqual([{}, { reason: "wrong period" }])
})

test("proof of payment is optional, checked, and sent by id", () => {
  const form = { reference: "T1", paidOn: "2026-12-23" }
  const pdf = new File(["%PDF-"], "slip.pdf", { type: "application/pdf" })
  const video = new File(["x"], "a.mp4", { type: "video/mp4" })
  expect(validatePaid({ ...form, proof: pdf }, "2026-12-23")).toEqual({})
  expect(validatePaid({ ...form, proof: video }, "2026-12-23").proof).toBeDefined()
  expect(paidBody(form, "f1")).toEqual({ paymentReference: "T1", paidOn: "2026-12-23", proofFileId: "f1" })
  expect("proofFileId" in paidBody(form)).toBe(false)
})
