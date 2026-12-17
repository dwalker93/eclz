import type { PaymentListParams } from "./types"

/** Every query key of the payments feature, from one root: invalidating `all` reaches the register, one payment and the allocators. */
export const paymentKeys = {
  all: ["payments"] as const,
  lists: () => [...paymentKeys.all, "list"] as const,
  /** The organization's day is part of the key: a date range means different days once the day turns. */
  list: (params: PaymentListParams, day: string | null) => [...paymentKeys.lists(), params, day] as const,
  detail: (id: string) => [...paymentKeys.all, "detail", id] as const,
  openItems: (id: string) => [...paymentKeys.all, "open-items", id] as const,
  cashOpenItems: (studentId: string, branchId: string, amount: string) => [...paymentKeys.all, "cash-open-items", studentId, branchId, amount] as const,
  options: (purpose: "verify" | "cash") => [...paymentKeys.all, "options", purpose] as const,
  cashStudents: (term: string) => [...paymentKeys.all, "cash-students", term] as const,
}
