export type PurchaseStatus = "pending" | "paid" | "cancelled"
export type PurchaseChannel = "online" | "physical"
export type HandoverFilter = "waiting" | "done" | "reversed"

export type PurchaseRow = {
  id: string
  status: PurchaseStatus
  channel: PurchaseChannel
  price: string
  purchasedAt: string
  handedOverAt: string | null
  contentTitle: string
  kind: "recording" | "file" | "physical_book"
  studentName: string
  studentNo: string
  branchName: string
  paymentReversed: boolean
}

export type PurchaseList = {
  purchases: PurchaseRow[]
  total: number
  summary: { total: number; paid: number; pending: number; waiting: number }
  timeZone: string
}

export type PurchaseDetail = PurchaseRow & {
  invoiceStatus: string | null
  invoiceDueDate: string | null
  handedOverByName: string | null
  canCancel: boolean
  canHandOver: boolean
  timeZone: string
}

export type SaleItem = {
  id: string
  title: string
  kind: PurchaseRow["kind"]
  price: string
  branchIds: string[]
}

export type SaleOptions = {
  storeOn: boolean
  branches: { id: string; name: string }[]
  items: SaleItem[]
}

export type SaleStudent = { id: string; name: string; studentNo: string }

export type PurchaseFilters = {
  search: string
  status: PurchaseStatus | "all"
  channel: PurchaseChannel | "all"
  handover: HandoverFilter | "all"
  branchId: string
  from: string
  to: string
  page: number
}

export type SaleBody = { studentId: string; contentId: string; branchId: string }
export type SaleResult = { purchaseId: string; existing: boolean }
