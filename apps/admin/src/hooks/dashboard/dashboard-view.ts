import type { Dashboard, DashboardPeriod } from "./types"

export const PERIODS: { value: DashboardPeriod; label: string }[] = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "month", label: "This month" },
]
export const periodLabel = (period: DashboardPeriod) => PERIODS.find((p) => p.value === period)!.label

export const dashboardQuery = (period: DashboardPeriod, branchId: string) =>
  new URLSearchParams({ period, ...(branchId !== "all" ? { branchId } : {}) }).toString()

/** A calendar day or month written out; both are read as UTC so the reader's own time zone cannot move them. */
const written = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(new Date(`${day}T00:00:00Z`))
export const dayText = (day: string) => written(day, { day: "numeric", month: "short", year: "numeric" })
export const monthText = (month: string) => written(`${month}-01`, { month: "short" })
export const timeRange = (startsAt: string, endsAt: string) => `${startsAt.slice(0, 5)}–${endsAt.slice(0, 5)}`

export const trendTotal = (trend: NonNullable<Dashboard["trend"]>) => (trend.reduce((sum, p) => sum + Math.round(Number(p.collected) * 100), 0) / 100).toFixed(2)

/** Nothing but the page itself: the person holds none of the permissions a panel needs, in the chosen branch. */
export const nothingToShow = (d: Dashboard) => !d.students && !d.courses && !d.sessions && !d.pending && !d.overdue && !d.recent && !d.trend

/** The count beside a menu item: nothing when there is none or the person may not know it. */
export const badgeText = (count: number | null | undefined) => (!count ? null : count > 99 ? "99+" : String(count))
