import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { paymentKeys } from "@/hooks/payments/keys"
import { dashboardQuery } from "./dashboard-view"
import type { Dashboard, DashboardPeriod } from "./types"

/** Figures move as other people work, so they are read again on each visit and every minute while on screen. */
export function useDashboard(period: DashboardPeriod, branchId: string) {
  return useQuery({
    queryKey: ["dashboard", period, branchId] as const,
    queryFn: ({ signal }) => api<Dashboard>(`/admin/dashboard?${dashboardQuery(period, branchId)}`, { signal }),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
    refetchInterval: 60_000,
  })
}

/** The menu's counts. Under the payments keys, so verifying or recording a payment reads them again at once. */
export function useMenuCounts() {
  return useQuery({
    queryKey: [...paymentKeys.all, "menu"] as const,
    queryFn: ({ signal }) => api<{ pendingPayments: number | null }>("/admin/dashboard/menu", { signal }),
    refetchInterval: 60_000,
  })
}
