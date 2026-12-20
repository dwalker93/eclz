/** The shapes of the invoices endpoints (`/admin/invoices…`), as the server sends them. Money is a decimal text; instants are ISO text; days are YYYY-MM-DD. */
export type InvoiceStatus = "pending" | "partial" | "paid" | "overdue" | "waived" | "cancelled"

/** The tabs of the register: every standing together, then one for each. */
export type InvoiceTab = "all" | InvoiceStatus

/** The server counts each standing, ignoring the status filter; "all" is their sum. */
export type InvoiceCounts = Record<InvoiceStatus, number>

export type InvoiceRow = {
  id: string
  studentId: string
  studentNo: string
  studentName: string
  branchId: string
  branchName: string
  issuedOn: string
  dueDate: string
  subtotal: string
  discountTotal: string
  total: string
  amountPaid: string
  status: InvoiceStatus
  installmentOptionId: string | null
  createdAt: string
  /** What is still owed: nothing for a cancelled invoice. */
  balance: string
}

export type InvoiceList = { invoices: InvoiceRow[]; total: number; counts: InvoiceCounts }

export type InvoiceListParams = {
  page: number
  tab: InvoiceTab
  search: string
  branchId: string
  issuedFrom: string
  issuedTo: string
  dueFrom: string
  dueTo: string
}

export type InvoiceItemKind = "recurring_fee" | "package_fee" | "content" | "adjustment" | "discount"

export type InvoiceItem = {
  id: string
  invoiceId: string
  kind: InvoiceItemKind
  description: string | null
  amount: string
  appliesToItemId: string | null
  cancelledAt: string | null
  periodStart: string | null
  periodEnd: string | null
  courseName: string | null
  createdAt: string
}

export type InvoiceInstallment = {
  seq: number
  dueDate: string
  amount: string
  amountPaid: string
  status: "pending" | "partial" | "paid" | "overdue"
}

export type InvoicePaymentReceipt = { id: string; receiptNo: string; status: string; issuedAt: string }

export type InvoicePayment = {
  id: string
  referenceNo: string | null
  amount: string
  status: string
  methodName: string
  methodType: string
  submittedAt: string
  verifiedAt: string | null
  /** What of this payment still counts toward the invoice, and what was reversed when the payment was voided. */
  allocated: string
  reversed: string
  receipts: InvoicePaymentReceipt[]
}

export type InvoiceDetail = {
  invoice: InvoiceRow
  items: InvoiceItem[]
  installments: InvoiceInstallment[]
  payments: InvoicePayment[]
  /** Whether the caller holds `invoices.adjust` in the invoice's branch. Only a hint for the buttons; the server checks again. */
  canAdjust: boolean
}

export type AdjustmentKind = "adjustment" | "discount"

/** The body of `POST /admin/invoices/:id/lines`: the amount is signed text, a discount is negative. */
export type AdjustLineInput = {
  kind: AdjustmentKind
  amount: string
  appliesToItemId?: string | null
  description: string
  reason: string
}
