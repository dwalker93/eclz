/** What `GET /admin/dashboard` sends. A panel the person may not see is null. Money is decimal text; days are YYYY-MM-DD. */
import type { PaymentRow } from "@/hooks/payments/types"

export type DashboardPeriod = "7d" | "30d" | "90d" | "month"

export type DashboardSession = {
  id: string
  courseName: string
  branchName: string
  lecturers: string | null
  sessionDate: string
  startsAt: string
  endsAt: string
}

export type Dashboard = {
  timeZone: string
  today: string
  from: string
  branches: { id: string; name: string }[]
  students: { active: number; total: number } | null
  courses: { active: number; classes: number; programs: number } | null
  sessions: { total: number; rows: DashboardSession[] } | null
  pending: { count: number; amount: string } | null
  overdue: { count: number; amount: string } | null
  recent: { rows: PaymentRow[]; submitted: number; pending: number; collected: string } | null
  trend: { month: string; collected: string }[] | null
}
