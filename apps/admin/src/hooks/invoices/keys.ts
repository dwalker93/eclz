import type { InvoiceListParams } from "./types"

/** Every query key of the invoices feature, from one root: invalidating `all` reaches the register and every open invoice. */
export const invoiceKeys = {
  all: ["invoices"] as const,
  lists: () => [...invoiceKeys.all, "list"] as const,
  /** The organization's day is part of the key: a day range, and what is overdue, mean different things once the day turns. */
  list: (params: InvoiceListParams, day: string | null) => [...invoiceKeys.lists(), params, day] as const,
  detail: (id: string) => [...invoiceKeys.all, "detail", id] as const,
}
