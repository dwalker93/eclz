/** The shapes of the payments endpoints (`/admin/payments…`), as the server sends them. Money is a decimal text; instants are ISO text; days are YYYY-MM-DD. */
export type PaymentStatus = "pending_verification" | "verified" | "rejected" | "voided"

/** The tabs of the register: one for each standing. */
export type PaymentTab = PaymentStatus

export type PaymentCounts = Record<PaymentStatus, number>

export type PaymentRow = {
  id: string
  status: PaymentStatus
  amount: string
  paidOn: string | null
  referenceNo: string | null
  submittedAt: string
  verifiedAt: string | null
  voidedAt: string | null
  rejectionReason: string | null
  voidReason: string | null
  studentId: string
  studentNo: string
  studentName: string
  branchId: string
  branchName: string
  methodId: string
  methodType: "bank_transfer" | "cash" | "gateway"
  methodLabel: string
  bankName: string | null
  bankAccountEnd: string | null
  hasSlip: boolean
  receiptNo: string | null
}

export type PaymentList = { payments: PaymentRow[]; total: number; counts: PaymentCounts }

export type PaymentListParams = {
  page: number
  tab: PaymentTab
  search: string
  branchId: string
  methodId: string
  from: string
  to: string
}

export type PaymentAllocation = {
  id: string
  invoiceId: string
  invoiceItemId: string
  amount: string
  reversedAt: string | null
  issuedOn: string
  dueDate: string
  itemKind: string
  itemDescription: string | null
}

export type PaymentReceipt = { id: string; receiptNo: string; status: string; issuedAt: string }

export type PaymentDetail = {
  payment: PaymentRow
  slip: { id: string; mimeType: string; sizeBytes: number } | null
  submittedByName: string | null
  verifiedByName: string | null
  voidedByName: string | null
  allocations: PaymentAllocation[]
  receipts: PaymentReceipt[]
}

export type OpenInvoice = { id: string; issuedOn: string; dueDate: string; status: string; total: string; amountPaid: string }
export type OpenItem = { invoiceId: string; itemId: string; kind: string; description: string | null; outstanding: string }
export type SplitLine = { invoiceId: string; invoiceItemId: string; amount: string }
export type DefaultSplit = { allocations: SplitLine[]; unallocated: string }

export type OpenItems = {
  payment?: { id: string; amount: string; studentId: string; branchId: string }
  invoices: OpenInvoice[]
  items: OpenItem[]
  defaultSplit: DefaultSplit | null
}

export type PaymentOptions = {
  methods: { id: string; type: string; label: string }[]
  bankAccounts: { id: string; branchId: string; bankName: string; accountName: string; accountEnd: string }[]
  branches: { id: string; name: string }[]
}

export type CashStudent = { studentId: string; studentNo: string; fullName: string; branchId: string; branchName: string; openInvoices: number }

export type AllocationLine = { invoiceItemId: string; amount: string }

export type CashPaymentInput = {
  studentId: string
  branchId: string
  amount: string
  paidOn?: string
  referenceNo?: string
  allocations: AllocationLine[]
  /** Names one collection of cash: the same id on every retry of it, so the server makes one payment. */
  operationId?: string
}
