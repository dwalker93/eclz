import type { CourseStatus, FeeBillingType, FeeFrequency } from "@/lib/courses-data"

export type OverdueAction = "none" | "notify" | "restrict" | "notify_and_restrict"

export type FeeRateRow = {
  id: string
  /** Null means the rate is for all grades. */
  gradeLevelId: string | null
  gradeName: string | null
  /** Decimal text such as "1500.00". */
  amount: string
  effectiveFrom: string
  /** Exclusive: the first day the rate no longer applies. Null means open-ended. */
  effectiveTo: string | null
}

export type InstallmentOptionRow = {
  id: string
  name: string
  installmentCount: number
  /** Decimal text such as "50.00". */
  downPaymentPercent: string
  intervalDays: number
  surchargePercent: string
  isActive: boolean
}

/** One fee structure of `GET /admin/fee-structures`, limited to the branches the signed-in staff member may see. */
export type FeeStructureRow = {
  id: string
  name: string
  branch: { id: string; name: string }
  course: { id: string; name: string; status: CourseStatus; subjectName: string; grades: { id: string; name: string }[] }
  intake: { id: string; name: string } | null
  isDefault: boolean
  billingType: FeeBillingType
  frequency: FeeFrequency | null
  accessDurationMonths: number | null
  /** Null means the organization's setting applies. */
  overdueGraceDays: number | null
  overdueAction: OverdueAction | null
  isActive: boolean
  createdAt: string
  rates: FeeRateRow[]
  installmentOptions: InstallmentOptionRow[]
  /** Active enrolments that use this structure. */
  activeEnrollments: number
}

export type InstallmentInput = {
  name: string
  installmentCount: number
  downPaymentPercent: string
  intervalDays: number
  surchargePercent: string
}

/** What `POST /admin/fee-structures` takes. */
export type FeeStructureInput = {
  courseId: string
  intakeId: string | null
  name: string
  billingType: FeeBillingType
  frequency: FeeFrequency | null
  accessDurationMonths: number | null
  isDefault: boolean
  overdueGraceDays: number | null
  overdueAction: OverdueAction | null
  rate: { amount: string; gradeLevelId: string | null; effectiveFrom: string }
  installmentOptions: InstallmentInput[]
}

/** What `PATCH /admin/fee-structures/:id` takes: only the fields that changed. The course and intake never change. */
export type FeeStructureEdit = Partial<
  Pick<FeeStructureInput, "name" | "billingType" | "frequency" | "accessDurationMonths" | "overdueGraceDays" | "overdueAction" | "isDefault"> & { isActive: boolean }
>

/** What `POST /admin/fee-structures/:id/rates` takes. */
export type RateInput = { gradeLevelId: string | null; amount: string; effectiveFrom: string }

/** What `PATCH /admin/installment-options/:id` takes: only the fields that changed. */
export type InstallmentEdit = Partial<InstallmentInput & { isActive: boolean }>
