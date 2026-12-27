"use client"

import { useState } from "react"
import type { ReactNode } from "react"
import Link from "next/link"

import { Badge } from "@workspace/ui/components/badge"
import { Button, buttonVariants } from "@workspace/ui/components/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@workspace/ui/components/chart"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"
import {
  BookOpenIcon,
  CalendarClockIcon,
  CalendarRangeIcon,
  ChartNoAxesCombinedIcon,
  ClockIcon,
  GraduationCapIcon,
  TriangleAlertIcon,
  WalletIcon,
} from "lucide-react"
import { Area, AreaChart, CartesianGrid, XAxis } from "recharts"

import { PaymentMethodLabel } from "@/components/payments/payment-method-label"
import { PaymentStatusBadge } from "@/components/payments/payment-status-badge"
import { dayText, monthText, nothingToShow, periodLabel, PERIODS, timeRange, trendTotal } from "@/hooks/dashboard/dashboard-view"
import type { Dashboard, DashboardPeriod } from "@/hooks/dashboard/types"
import { useDashboard } from "@/hooks/dashboard/use-dashboard"
import { formatInstant, formatMoney } from "@/hooks/payments/payment-view"

const chartConfig = { collected: { label: "Collected", color: "var(--primary)" } } satisfies ChartConfig

export function DashboardOverview() {
  const [period, setPeriod] = useState<DashboardPeriod>("30d")
  const [branchId, setBranchId] = useState("all")
  // The list of branches is kept while another one loads, so the filter does not vanish under the pointer.
  const query = useDashboard(period, branchId)
  const data = query.data
  const branches = [{ value: "all", label: "All branches" }, ...(data?.branches.map((b) => ({ value: b.id, label: b.name })) ?? [])]

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
            <p className="text-sm text-muted-foreground">{data ? `Your institute as of ${dayText(data.today)}.` : "Your institute today."}</p>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            {branches.length > 2 ? (
              <Select items={branches} value={branchId} onValueChange={(value) => setBranchId(value ?? "all")}>
                <SelectTrigger className="w-full sm:w-44" aria-label="Branch">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {branches.map((b) => (
                    <SelectItem key={b.value} value={b.value}>
                      {b.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            {!data || data.recent ? (
              <Select items={PERIODS} value={period} onValueChange={(value) => setPeriod((value ?? "30d") as DashboardPeriod)}>
                <SelectTrigger className="w-full sm:w-44" aria-label="Payment period">
                  <CalendarRangeIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PERIODS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
        </div>

        {query.error ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
            <span className="text-destructive">{query.error.message}</span>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </div>
        ) : null}

        {/* While another period or branch loads, the old figures would sit under the new label. */}
        {!data || query.isPlaceholderData ? (
          query.error ? null : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="status" aria-label="Loading the dashboard">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-32 w-full" />
              ))}
            </div>
          )
        ) : nothingToShow(data) ? (
          <Card className="py-0">
            <p role="status" className="px-6 py-16 text-center text-sm text-muted-foreground">
              Your role has nothing to summarise here. Use the menu to open the pages you work with.
            </p>
          </Card>
        ) : (
          <Panels data={data} period={period} />
        )}
      </div>
    </main>
  )
}

function Panels({ data, period }: { data: Dashboard; period: DashboardPeriod }) {
  const { students, courses, pending, overdue, recent, sessions, trend } = data
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {students ? <Kpi icon={<GraduationCapIcon aria-hidden="true" />} value={students.active} label="Active students" hint={`${students.total} students on roll`} href="/students" /> : null}
        {courses ? <Kpi icon={<BookOpenIcon aria-hidden="true" />} value={courses.active} label="Active courses & classes" hint={`${courses.classes} classes · ${courses.programs} programs`} href="/courses" /> : null}
        {pending ? <Kpi icon={<ClockIcon aria-hidden="true" />} value={pending.count} label="Pending payment verification" hint={`${formatMoney(pending.amount)} awaiting review`} attention={pending.count > 0} href="/payments" /> : null}
        {overdue ? <Kpi icon={<TriangleAlertIcon aria-hidden="true" />} value={overdue.count} label="Overdue invoices" hint={`${formatMoney(overdue.amount)} overdue`} attention={overdue.count > 0} href="/invoices" /> : null}
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-3">
        {recent ? (
          <Card className="min-w-0 gap-0 py-0 xl:col-span-2">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
              <div className="flex flex-col gap-0.5">
                <CardTitle className="flex items-center gap-2">
                  <WalletIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                  Recent payments
                </CardTitle>
                <CardDescription>
                  {periodLabel(period)}: {recent.submitted} submitted, {formatMoney(recent.collected)} collected
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="rounded-full">
                  {recent.pending} pending
                </Badge>
                <Link href="/payments" className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Open payments
                </Link>
              </div>
            </CardHeader>
            {recent.rows.length === 0 ? (
              <Empty icon={<WalletIcon className="size-5" aria-hidden="true" />} title="No payments in this period" description={`Nothing was submitted between ${dayText(data.from)} and ${dayText(data.today)}.`} />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4 sm:pl-6">Student</TableHead>
                    <TableHead>Branch</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead>Submitted</TableHead>
                    <TableHead className="pr-4 sm:pr-6">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recent.rows.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="py-3 pl-4 sm:pl-6">
                        <div className="flex flex-col">
                          <span className="font-medium">{p.studentName}</span>
                          <span className="text-xs text-muted-foreground">{p.studentNo}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{p.branchName}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(p.amount)}</TableCell>
                      <TableCell>
                        <PaymentMethodLabel method={p.methodType} />
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{formatInstant(p.submittedAt, data.timeZone)}</TableCell>
                      <TableCell className="pr-4 sm:pr-6">
                        <PaymentStatusBadge status={p.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>
        ) : null}

        <div className={cn("flex min-w-0 flex-col gap-6", !recent && "xl:col-span-3")}>
          {sessions ? (
            <Card className="gap-0 py-0">
              <CardHeader className="border-b px-4 py-4 sm:px-6">
                <CardTitle className="flex items-center gap-2">
                  <CalendarClockIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                  Upcoming class sessions
                </CardTitle>
                <CardDescription>{sessions.total} scheduled from now</CardDescription>
              </CardHeader>
              {sessions.rows.length === 0 ? (
                <Empty icon={<CalendarClockIcon className="size-5" aria-hidden="true" />} title="No upcoming sessions" description="Dated sessions appear here once they are scheduled." />
              ) : (
                <ul aria-label="Upcoming class sessions" className="flex flex-col divide-y">
                  {sessions.rows.map((s) => (
                    <li key={s.id} className="flex flex-col gap-0.5 px-4 py-3 sm:px-6">
                      <span className="truncate text-sm font-medium">{s.courseName}</span>
                      <span className="text-xs text-muted-foreground">
                        {dayText(s.sessionDate)} · {timeRange(s.startsAt, s.endsAt)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {s.branchName}
                        {s.lecturers ? ` · ${s.lecturers}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ) : null}

          {trend ? (
            <Card className="gap-0 py-0">
              <CardHeader className="flex flex-row items-center justify-between gap-2 border-b px-4 py-4 sm:px-6">
                <div className="flex flex-col gap-0.5">
                  <CardTitle className="flex items-center gap-2">
                    <ChartNoAxesCombinedIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                    Collections trend
                  </CardTitle>
                  <CardDescription>Verified payments · last {trend.length} months</CardDescription>
                </div>
                <span className="text-sm font-medium tabular-nums">{formatMoney(trendTotal(trend))}</span>
              </CardHeader>
              <CardContent className="px-2 py-4 sm:px-4">
                <ChartContainer config={chartConfig} className="h-40 w-full">
                  <AreaChart accessibilityLayer data={trend.map((p) => ({ label: monthText(p.month), collected: Number(p.collected) }))} margin={{ left: 12, right: 12, top: 4, bottom: 0 }}>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
                    <ChartTooltip cursor={false} content={<ChartTooltipContent formatter={(value) => <span className="font-mono font-medium text-foreground tabular-nums">{formatMoney(String(value))}</span>} />} />
                    <Area dataKey="collected" type="monotone" fill="var(--color-collected)" fillOpacity={0.2} stroke="var(--color-collected)" strokeWidth={2} />
                  </AreaChart>
                </ChartContainer>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  )
}

function Kpi({ icon, value, label, hint, attention, href }: { icon: ReactNode; value: number; label: string; hint: string; attention?: boolean; href: string }) {
  return (
    <Link href={href} className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <Card size="sm" className="h-full gap-1.5 hover:bg-muted/40" data-testid={`kpi-${href.slice(1)}`}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-primary [&>svg]:size-4">{icon}</div>
          {attention ? (
            <Badge variant="outline" className="rounded-full border-amber-600/20 bg-amber-500/10 text-amber-700 dark:border-amber-400/20 dark:text-amber-400">
              Needs attention
            </Badge>
          ) : null}
        </CardHeader>
        <div className="flex flex-col gap-0.5 px-4">
          <span className="text-2xl font-semibold tabular-nums">{value}</span>
          <span className="text-sm font-medium">{label}</span>
          <span className="text-xs text-muted-foreground">{hint}</span>
        </div>
      </Card>
    </Link>
  )
}

function Empty({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-14 text-center">
      <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">{icon}</div>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="max-w-md text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  )
}
