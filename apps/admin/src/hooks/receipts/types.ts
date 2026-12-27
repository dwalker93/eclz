export type ReceiptStatus = "issued" | "void"
export type MethodType = "bank_transfer" | "cash" | "gateway"

export type ReceiptRow = {
  id: string
  receiptNo: string
  status: ReceiptStatus
  issuedAt: string
  branchName: string
  studentName: string
  studentNo: string
  amount: string
  methodType: MethodType
  referenceNo: string | null
}

export type ReceiptList = {
  receipts: ReceiptRow[]
  total: number
  summary: { total: number; issued: number; voided: number; issuedValue: string }
  branches: { id: string; name: string }[]
  timeZone: string
}

export type ReceiptDetail = {
  id: string
  receiptNo: string
  status: ReceiptStatus
  issuedAt: string
  verificationCode: string
  paymentId: string
  amount: string
  methodType: MethodType
  methodLabel: string | null
  bankName: string | null
  referenceNo: string | null
  paidOn: string | null
  voidedAt: string | null
  voidReason: string | null
  studentName: string
  studentNo: string
  branchName: string
  branchAddress: string | null
  branchPhone: string | null
  organizationName: string
  timeZone: string
  verifiedByName: string | null
  lines: { amount: string; kind: string; description: string | null; dueDate: string | null }[]
}

export type ReceiptCheck = { valid: boolean; reason: "not_found" | "void" | "bad_signature" | "tampered" | null }

export type ReceiptFilters = {
  search: string
  status: ReceiptStatus | "all"
  branchId: string
  from: string
  to: string
  page: number
}

export type Account = { name: string | null; email: string | null; phone: string | null }
