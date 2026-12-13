export type FeeExceptionKind = "alternate_option" | "discount"
export type DiscountType = "percent" | "fixed"
export type FeeExceptionStatus = "active" | "scheduled" | "ended"

/** One row of `GET /admin/fee-exceptions`. Dates are YYYY-MM-DD; `effectiveTo` is exclusive (the first day it no longer applies) and null when open-ended. */
export type FeeExceptionRow = {
  id: string
  enrollmentId: string
  studentId: string
  studentName: string
  studentNo: string
  courseId: string
  courseName: string
  branchId: string
  branchName: string
  kind: FeeExceptionKind
  alternateFeeStructureId: string | null
  alternateFeeName: string | null
  discountType: DiscountType | null
  /** Decimal text such as "10.00". */
  discountValue: string | null
  effectiveFrom: string
  effectiveTo: string | null
  reason: string
  createdByName: string | null
  endedByName: string | null
  /** An instant (ISO timestamp). */
  createdAt: string
  /** Worked out by the server on the organization's day. */
  status: FeeExceptionStatus
}

/** `GET /admin/fee-exceptions`: one page, and how many exceptions match in all. */
export type FeeExceptionList = { exceptions: FeeExceptionRow[]; total: number }

/** `GET /admin/fee-exceptions/summary`: counts over every exception the staff member may see, not narrowed by the screen's filters. */
export type FeeExceptionSummary = {
  total: number
  active: number
  scheduled: number
  ended: number
  alternateOptions: number
  discounts: number
  /** Whether the fee exceptions module is switched on. Reading works either way; adding and ending need it. */
  enabled: boolean
}

export type FeeExceptionListParams = {
  /** 0-based. */
  page: number
  search: string
  /** "all" or a standing. */
  status: string
  /** "all" or a class id. */
  courseId: string
  /** "all" or a kind. */
  kind: string
}

/** What `POST /admin/fee-exceptions` takes. */
export type CreateFeeExceptionInput = {
  enrollmentId: string
  kind: FeeExceptionKind
  alternateFeeStructureId?: string
  discountType?: DiscountType
  discountValue?: string
  effectiveFrom: string
  effectiveTo?: string | null
  reason: string
}
