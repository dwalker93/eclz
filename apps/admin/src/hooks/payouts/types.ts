export type PayoutStatus = "draft" | "approved" | "paid"
export type PayoutTab = "all" | PayoutStatus
export type PayoutBlocker = "no_entries" | "net_not_positive"

export type PayoutRow = {
  id: string
  lecturerId: string
  lecturerName: string
  periodStart: string
  /** Exclusive: the payout holds what was earned before this day. */
  periodEnd: string
  status: PayoutStatus
  grossCollected: string
  commissionTotal: string
  netPayable: string
  paidOn: string | null
  paymentReference: string | null
  proofFileId: string | null
}

export type PayoutRegister = {
  payouts: PayoutRow[]
  total: number
  counts: Record<PayoutStatus, number>
}

export type PayoutEntry = {
  id: string
  entryType: "accrual" | "reversal"
  calcTypeApplied: "percent" | "fixed_per_student_month"
  rateApplied: string
  sharePercentApplied: string
  basisApplied: string
  capped: boolean
  baseAmount: string
  commissionAmount: string
  teacherAmount: string
  studentNo: string | null
  studentName: string | null
  courseName: string | null
  itemDescription: string | null
  paymentReference: string | null
  paymentPaidOn: string | null
}

export type PayoutDetail = {
  payout: PayoutRow
  approvedByName: string | null
  entries: PayoutEntry[]
}

export type PayoutBalance = {
  lecturerId: string
  lecturerName: string
  entryCount: number
  gross: string
  commission: string
  net: string
  blocker: PayoutBlocker | null
}

export type PayoutPreview = Omit<PayoutBalance, "lecturerName"> & {
  periodEnd: string | null
}

export type CreatePayoutBody = {
  lecturerId: string
  periodEnd: string
  periodStart?: string
}

export type CreatePayoutResult =
  | { status: "created"; payout: { id: string } }
  | { status: "carried_forward"; reason: PayoutBlocker; net: string }

export type PayoutListParams = {
  tab: PayoutTab
  search: string
  /** First and last day of the range, by each payout's last day. Empty for no limit. */
  from: string
  to: string
  /** 0-based. */
  page: number
}
