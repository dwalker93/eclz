import { afterEach, describe, expect, test } from "bun:test"

import { PURPOSES } from "../../../../packages/api/src/files"
import { balanceOf, blockedReason, SLIP_MAX, SLIP_TYPES, staleDraft, slipProblem, slipType, todayIn, uploadSlip, validatePayment, type Billing, type Invoice, type PaymentForm } from "./billing"

const billing: Billing = {
  student: { id: "s1", fullName: "A", studentNo: "1" },
  organizationName: "Org",
  timeZone: "Asia/Colombo",
  outstanding: "1500.00",
  owedByBranch: [{ branchId: "b1", amount: "1500.00" }],
  invoices: [],
  payments: [],
  receipts: [],
  accounts: [{ id: "a1", branchId: "b1", branchName: "Colombo", bankName: "Bank", bankBranch: null, accountName: "Org", accountNumber: "1" }],
  transfersOn: true,
  canSubmit: true,
  waiting: 0,
  maxWaiting: 3,
  uploadsOn: true,
}
const slip = new File(["%PDF-"], "slip.pdf", { type: "application/pdf" })
const form: PaymentForm = { bankAccountId: "a1", amount: "1500", paidOn: "2026-12-26", referenceNo: "R1", slip }
const check = (change: Partial<PaymentForm>) => validatePayment({ ...form, ...change }, billing, "2026-12-26")

describe("the payment form", () => {
  test("the screen's slip limit and types are the server's", () => {
    expect(SLIP_MAX).toBe(PURPOSES.payment_slip.max)
    expect([...new Set(Object.values(SLIP_TYPES))].sort()).toEqual(Object.keys(PURPOSES.payment_slip.types).sort())
  })
  test("a complete one has nothing to say", () => expect(check({})).toEqual({}))
  test("needs an account, an amount no more than is due there, a date not after today, a reference and a slip", () => {
    expect(check({ bankAccountId: "" }).bankAccountId).toBeDefined()
    for (const amount of ["", "0", "-1", "1,000", "10.001", "1e3"]) expect(check({ amount }).amount).toBe("Enter the amount you paid.")
    expect(check({ amount: "1500.01" }).amount).toContain("Only LKR 1,500.00")
    expect(check({ paidOn: "" }).paidOn).toBeDefined()
    expect(check({ paidOn: "2026-12-27" }).paidOn).toContain("future")
    expect(check({ referenceNo: "  " }).referenceNo).toBeDefined()
    expect(check({ referenceNo: "x".repeat(101) }).referenceNo).toBeDefined()
    expect(check({ slip: null }).slip).toBe("Attach the payment slip.")
    expect(check({ slip: new File(["x"], "a.mp4", { type: "video/mp4" }) }).slip).toContain("type")
  })
  test("a slip is a PDF or picture, not empty, up to 5 MB", () => {
    expect(slipType({ name: "A.JPG", type: "", size: 1 })).toBe("image/jpeg")
    expect(slipType({ name: "a.pdf", type: "text/html", size: 1 })).toBeNull()
    expect(slipProblem({ name: "a.pdf", type: "application/pdf", size: 5 * 1024 * 1024 })).toBeUndefined()
    expect(slipProblem({ name: "a.pdf", type: "application/pdf", size: 5 * 1024 * 1024 + 1 })).toContain("large")
    expect(slipProblem({ name: "a.pdf", type: "application/pdf", size: 0 })).toContain("empty")
  })
})

describe("what the page says", () => {
  test("why a payment cannot be sent", () => {
    expect(blockedReason(billing)).toBeNull()
    expect(blockedReason({ ...billing, outstanding: "0.00" })).toBe("Nothing is due.")
    expect(blockedReason({ ...billing, transfersOn: false })).toContain("not being accepted")
    expect(blockedReason({ ...billing, accounts: [] })).toContain("No bank account")
    expect(blockedReason({ ...billing, uploadsOn: false })).toContain("cannot be uploaded")
    expect(blockedReason({ ...billing, waiting: 3 })).toContain("3 payments are waiting")
  })
  test("an invoice's balance, and nothing for a waived one", () => {
    const invoice = { total: "100.10", amountPaid: "0.20", status: "partial" } as Invoice
    expect(balanceOf(invoice)).toBe("99.90")
    expect(balanceOf({ ...invoice, status: "waived" })).toBe("0.00")
  })
  test("today is the organization's day", () => {
    expect(todayIn("Asia/Colombo", new Date("2026-12-26T20:00:00Z"))).toBe("2026-12-27")
  })
})

const real = globalThis.fetch
afterEach(() => {
  globalThis.fetch = real
})

describe("sending a slip", () => {
  const answer = (storage: number) => {
    const seen: [string, RequestInit][] = []
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      seen.push([url, init])
      if (url === "/api/v1/parent/uploads") return Response.json({ url: "https://store.example/x", headers: { "content-type": "application/pdf" }, token: "t" })
      if (url === "/api/v1/parent/uploads/complete") return Response.json({ fileId: "f1" }, { status: 201 })
      return new Response(null, { status: storage })
    }) as typeof fetch
    return seen
  }
  test("asks for a link, sends the file without cookies, then has it recorded", async () => {
    const seen = answer(200)
    expect(await uploadSlip("/parent", slip)).toBe("f1")
    expect(seen.map(([url]) => url)).toEqual(["/api/v1/parent/uploads", "https://store.example/x", "/api/v1/parent/uploads/complete"])
    expect(JSON.parse(seen[0]![1].body as string)).toEqual({ purpose: "payment_slip", type: "application/pdf", size: slip.size })
    expect(seen[1]![1]).toEqual({ method: "PUT", headers: { "content-type": "application/pdf" }, body: slip })
  })
  test("a slip storage refuses is not recorded", async () => {
    const seen = answer(403)
    await expect(uploadSlip("/parent", slip)).rejects.toThrow("refused")
    expect(seen).toHaveLength(2)
  })
})

describe("a form left open", () => {
  const account = { id: "a", branchId: "b", branchName: "Colombo", bankName: "Bank", bankBranch: null, accountName: "Institute", accountNumber: "123" }
  const b = (over: object = {}) => ({ student: { id: "s1", fullName: "A", studentNo: "1" }, accounts: [account], ...over }) as unknown as Parameters<typeof staleDraft>[0]

  test("can be sent while the student and the chosen account are as shown", () => {
    expect(staleDraft(b(), "s1", account)).toBeNull()
    expect(staleDraft(b(), "s1", undefined)).toBeNull()
    expect(staleDraft(b({ accounts: [{ ...account, accountName: "Renamed" }] }), "s1", account)).toBeNull()
  })

  test("stops when the student, the bank, the number or the account itself changed", () => {
    expect(staleDraft(b(), "s2", account)).toContain("different student")
    for (const accounts of [[{ ...account, accountNumber: "124" }], [{ ...account, bankName: "Other" }], []]) {
      expect(staleDraft(b({ accounts }), "s1", account)).toContain("has changed")
    }
  })
})
