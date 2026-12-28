import { api, ApiError } from "@/lib/api-client"

/** The billing screens of the student and parent portals: what the API sends, how it is written, and what the payment form checks. */

export type InvoiceStatus = "pending" | "partial" | "paid" | "overdue" | "waived"
export type PaymentStatus = "pending_verification" | "verified" | "rejected" | "voided"

export type Invoice = {
  id: string
  branchId: string
  branchName: string
  issuedOn: string
  dueDate: string
  total: string
  amountPaid: string
  status: InvoiceStatus
  items: { description: string | null; kind: string; amount: string }[]
  installments: { seq: number; dueDate: string; amount: string; amountPaid: string; status: string }[]
}

export type Payment = {
  id: string
  amount: string
  status: PaymentStatus
  paidOn: string | null
  submittedAt: string
  referenceNo: string | null
  rejectionReason: string | null
  methodType: "bank_transfer" | "cash" | "gateway"
  bankName: string | null
  branchName: string
}

export type ReceiptRow = { id: string; receiptNo: string; status: "issued" | "void"; issuedAt: string; paymentId: string; amount: string }

export type Account = {
  id: string
  branchId: string
  branchName: string
  bankName: string
  bankBranch: string | null
  accountName: string
  accountNumber: string
}

export type Billing = {
  student: { id: string; fullName: string; studentNo: string }
  organizationName: string
  timeZone: string
  outstanding: string
  owedByBranch: { branchId: string; amount: string }[]
  invoices: Invoice[]
  payments: Payment[]
  receipts: ReceiptRow[]
  accounts: Account[]
  transfersOn: boolean
  canSubmit: boolean
  waiting: number
  maxWaiting: number
  uploadsOn: boolean
}

export const invoiceStatusText: Record<InvoiceStatus, string> = {
  pending: "Due",
  partial: "Partly paid",
  paid: "Paid",
  overdue: "Overdue",
  waived: "Waived",
}
export const paymentStatusText: Record<PaymentStatus, string> = {
  pending_verification: "Waiting to be checked",
  verified: "Verified",
  rejected: "Rejected",
  voided: "Voided",
}
export const methodText = { bank_transfer: "Bank transfer", cash: "Cash", gateway: "Online" }

export function money(amount: string): string {
  const n = Number(amount)
  if (!Number.isFinite(n)) return amount
  return `LKR ${new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`
}

/** A calendar day ("2026-12-04") as "04 Dec 2026", the same day wherever the browser is. */
export function dayText(day: string | null): string {
  if (!day) return "—"
  const d = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return "—"
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(d)
}

export function instantText(iso: string | null, timeZone: string): string {
  if (!iso) return "—"
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone }).format(new Date(iso))
}

/** Today as the organization counts it, for the date field. */
export const todayIn = (timeZone: string, now: Date = new Date()) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(now)

export const itemText = (item: { description: string | null; kind: string }) =>
  item.description ?? item.kind.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())

export const balanceOf = (i: Invoice) => (i.status === "waived" ? "0.00" : ((Math.round(Number(i.total) * 100) - Math.round(Number(i.amountPaid) * 100)) / 100).toFixed(2))

/** Why a payment cannot be sent now, or null when it can. */
export function blockedReason(b: Billing): string | null {
  if (Number(b.outstanding) <= 0) return "Nothing is due."
  if (!b.transfersOn) return "Bank transfers are not being accepted. Please contact the office."
  if (b.accounts.length === 0) return "No bank account is set up for this branch yet. Please contact the office."
  if (!b.uploadsOn) return "Payment slips cannot be uploaded yet. Please contact the office."
  if (b.waiting >= b.maxWaiting) return `${b.waiting} payments are waiting to be checked. You can send another once one is verified.`
  return null
}

/**
 * Why a payment form that has been open a while can no longer be sent, or null. `studentId` and `chosen` are what the form showed when they were
 * taken, so that a slip and reference for one transfer are never sent with details that replaced them.
 */
export function staleDraft(b: Billing, studentId: string, chosen: Account | undefined): string | null {
  if (b.student.id !== studentId) return "This page now shows a different student. Close this and start again."
  if (!chosen) return null
  const now = b.accounts.find((a) => a.id === chosen.id)
  if (now && now.bankName === chosen.bankName && now.accountNumber === chosen.accountNumber) return null
  return "The bank account you chose has changed. Close this, check the details and start again. If you already paid into the old account, contact the office."
}

export const SLIP_MAX = 5 * 1024 * 1024
export const SLIP_TYPES: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" }
export const SLIP_HINT = "PDF or photo, up to 5 MB."
export const SLIP_ACCEPT = Object.entries(SLIP_TYPES).flatMap(([ext, type]) => [`.${ext}`, type]).join(",")

type Chosen = { name: string; type: string; size: number }

export function slipType(file: Chosen): string | null {
  if (file.type) return Object.values(SLIP_TYPES).includes(file.type) ? file.type : null
  return SLIP_TYPES[file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase()] ?? null
}

export function slipProblem(file: Chosen): string | undefined {
  if (!slipType(file)) return `This type of file can’t be used. ${SLIP_HINT}`
  if (file.size === 0) return "The file is empty."
  if (file.size > SLIP_MAX) return `The file is too large. ${SLIP_HINT}`
  return undefined
}

export type PaymentForm = { bankAccountId: string; amount: string; paidOn: string; referenceNo: string; slip: File | null }
export type PaymentErrors = Partial<Record<keyof PaymentForm, string>>

/** The server checks all of this again; these only answer before anything is uploaded. */
export function validatePayment(form: PaymentForm, b: Billing, today: string): PaymentErrors {
  const errors: PaymentErrors = {}
  const account = b.accounts.find((a) => a.id === form.bankAccountId)
  if (!account) errors.bankAccountId = "Choose the account you paid into."
  const amount = form.amount.trim()
  const due = b.owedByBranch.find((o) => o.branchId === account?.branchId)?.amount
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount) || !(Number(amount) > 0)) errors.amount = "Enter the amount you paid."
  else if (due !== undefined && Number(amount) > Number(due)) errors.amount = `Only ${money(due)} is due in this branch.`
  if (!form.paidOn) errors.paidOn = "Enter the date on the slip."
  else if (form.paidOn > today) errors.paidOn = "The date cannot be in the future."
  const reference = form.referenceNo.trim()
  if (!reference) errors.referenceNo = "Enter the bank’s reference number."
  else if (reference.length > 100) errors.referenceNo = "Use at most 100 characters."
  if (!form.slip) errors.slip = "Attach the payment slip."
  else {
    const problem = slipProblem(form.slip)
    if (problem) errors.slip = problem
  }
  return errors
}

/** Sends the slip to storage through a link the app gives, then has the app check and record it. `base` is "/student" or "/parent". */
export async function uploadSlip(base: string, file: File): Promise<string> {
  const type = slipType(file)
  if (!type) throw new ApiError(400, "invalid_input", slipProblem(file)!)
  const link = await api<{ url: string; headers: Record<string, string>; token: string }>(`${base}/uploads`, {
    method: "POST",
    body: { purpose: "payment_slip", type, size: file.size },
  })
  let sent: Response
  try {
    // No cookies go to storage: the link itself is the permission.
    sent = await fetch(link.url, { method: "PUT", headers: link.headers, body: file })
  } catch {
    throw new ApiError(0, "network", "The slip could not be sent. Check your connection and try again.")
  }
  if (!sent.ok) throw new ApiError(sent.status, "upload_failed", "The slip was refused. Try again.")
  return (await api<{ fileId: string }>(`${base}/uploads/complete`, { method: "POST", body: { token: link.token } })).fileId
}
