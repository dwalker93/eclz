"use client"

import { useEffect, useState } from "react"
import type { KeyboardEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Skeleton } from "@workspace/ui/components/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import {
  HandCoinsIcon,
  PlusIcon,
  PowerIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  XIcon,
} from "lucide-react"

import { PayoutCreateDialog } from "@/components/teacher-payouts/payout-create-dialog"
import { PayoutDetailSheet } from "@/components/teacher-payouts/payout-detail-sheet"
import { PayoutStatusBadge } from "@/components/teacher-payouts/payout-status-badge"
import {
  accessState,
  blockerText,
  money,
  nextTab,
  pageCount,
  PAYOUT_SEARCH_MAX,
  payoutTabs,
  periodText,
  rangeIsReversed,
  shownRange,
  tabCount,
  tabLabels,
} from "@/hooks/payouts/payout-view"
import type { PayoutTab } from "@/hooks/payouts/types"
import {
  usePayoutBalances,
  usePayoutRegister,
} from "@/hooks/payouts/use-payouts"

/**
 * Teacher payouts: who is ready to be paid, and the register of payouts by standing, all from the server. A payout is opened in a sheet for its entries and
 * its actions.
 */
export function TeacherPayoutsDirectory() {
  const [tab, setTab] = useState<PayoutTab>("all")
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  /** Null when the create dialog is closed; the lecturer it was opened for, or "" to choose one. */
  const [creating, setCreating] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const reversed = rangeIsReversed(from, to)
  const query = usePayoutRegister({ tab, search, from, to, page }, !reversed)
  const balances = usePayoutBalances()
  // Rows and counts are shown only for an answer to the current question.
  const data =
    !reversed && !query.isPlaceholderData ? query.data : undefined
  const total = data?.total ?? 0
  const range = data ? shownRange(page, data.payouts.length, total) : null
  const all = balances.data?.balances ?? []
  const ready = all.filter((b) => b.blocker === null)
  const waiting = all.filter((b) => b.blocker !== null)
  const access = accessState(query.error) ?? accessState(balances.error)

  // A page past the end (the last draft on it was approved or discarded) falls back to the last one.
  useEffect(() => {
    if (data && page > pageCount(data.total) - 1)
      setPage(pageCount(data.total) - 1)
  }, [data, page])

  function changeTab(next: PayoutTab) {
    setTab(next)
    setPage(0)
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = nextTab(tab, event.key)
    if (!next) return
    event.preventDefault()
    changeTab(next)
    document.getElementById(`payout-tab-${next}`)?.focus()
  }

  const heading = (
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-semibold tracking-tight">Teacher Payouts</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Pay lecturers what they have earned after commission. Create a draft,
        approve it, then record the payment.
      </p>
    </div>
  )

  if (access) {
    return (
      <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-6">
          {heading}
          <Card className="py-0">
            <div
              role="status"
              className="flex flex-col items-center gap-3 px-6 py-16 text-center"
            >
              {access === "forbidden" ? (
                <ShieldAlertIcon
                  className="size-6 text-muted-foreground"
                  aria-hidden="true"
                />
              ) : (
                <PowerIcon
                  className="size-6 text-muted-foreground"
                  aria-hidden="true"
                />
              )}
              <p className="text-base font-medium">
                {access === "forbidden"
                  ? "You do not have permission"
                  : "The commissions module is switched off"}
              </p>
              <p className="max-w-md text-sm text-muted-foreground">
                {access === "forbidden"
                  ? "Teacher payouts need the “manage payouts” permission across all branches."
                  : "Payouts and earnings are kept. They show again when the module is switched on in the organization settings."}
              </p>
            </div>
          </Card>
        </div>
      </main>
    )
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {heading}
          <Button onClick={() => setCreating("")} disabled={ready.length === 0}>
            <PlusIcon data-icon="inline-start" />
            Create payout
          </Button>
        </div>

        {notice ? (
          <div
            role="status"
            className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm"
          >
            <span>{notice}</span>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notice"
            >
              <XIcon />
            </Button>
          </div>
        ) : null}

        <Card className="gap-0 py-0">
          <CardHeader className="border-b px-4 py-4 sm:px-6">
            <CardTitle className="flex items-center gap-2">
              <HandCoinsIcon className="size-4" aria-hidden="true" />
              Ready to pay
            </CardTitle>
            <CardDescription>
              Lecturers with earnings that no payout holds yet.
            </CardDescription>
          </CardHeader>
          {balances.isError ? (
            <div
              role="alert"
              className="flex items-center gap-3 px-4 py-3 text-sm text-destructive sm:px-6"
            >
              <p>{balances.error.message}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void balances.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : null}
          {!balances.data ? (
            balances.isError ? null : (
              <div className="p-4 sm:px-6">
                <Skeleton className="h-10 w-full" />
              </div>
            )
          ) : all.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground sm:px-6">
              Nothing is waiting to be paid.
            </p>
          ) : (
            <ul aria-label="Unpaid earnings" className="divide-y">
              {[...ready, ...waiting].map((b) => (
                <li
                  key={b.lecturerId}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm sm:px-6"
                >
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium">{b.lecturerName}</span>
                    <span className="text-xs text-muted-foreground">
                      {b.entryCount}{" "}
                      {b.entryCount === 1 ? "entry" : "entries"}
                      {b.blocker ? ` · ${blockerText(b.blocker)}` : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-medium tabular-nums">
                      {money(b.net)}
                    </span>
                    {b.blocker ? null : (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setCreating(b.lecturerId)}
                        aria-label={`Create payout for ${b.lecturerName}`}
                      >
                        Create payout
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div
          role="tablist"
          aria-label="Payout status"
          onKeyDown={handleTabKeyDown}
          className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1"
        >
          {payoutTabs.map((t) => (
            <Button
              key={t}
              id={`payout-tab-${t}`}
              role="tab"
              aria-selected={tab === t}
              aria-controls="payout-panel"
              tabIndex={tab === t ? 0 : -1}
              variant={tab === t ? "secondary" : "ghost"}
              size="sm"
              onClick={() => changeTab(t)}
            >
              {tabLabels[t]}
              <span className="text-muted-foreground tabular-nums">
                {tabCount(data?.counts, t) ?? "—"}
              </span>
            </Button>
          ))}
        </div>

        <Card
          id="payout-panel"
          role="tabpanel"
          aria-labelledby={`payout-tab-${tab}`}
          className="gap-0 py-0"
        >
          <div className="flex flex-wrap items-end gap-3 border-b px-4 py-3 sm:px-6">
            <div className="flex min-w-48 flex-1 flex-col gap-1.5">
              <Label htmlFor="payout-search">Lecturer</Label>
              <Input
                id="payout-search"
                type="search"
                value={input}
                maxLength={PAYOUT_SEARCH_MAX}
                placeholder="Search by name"
                onChange={(e) => setInput(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="payout-from">Period ends from</Label>
              <Input
                id="payout-from"
                type="date"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value)
                  setPage(0)
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="payout-to">to</Label>
              <Input
                id="payout-to"
                type="date"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value)
                  setPage(0)
                }}
              />
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={query.isFetching || reversed}
              onClick={() => {
                void query.refetch()
                void balances.refetch()
              }}
            >
              <RefreshCwIcon
                data-icon="inline-start"
                className={query.isFetching ? "animate-spin" : undefined}
              />
              Refresh
            </Button>
          </div>

          {reversed ? (
            <p role="alert" className="px-4 py-3 text-sm text-destructive sm:px-6">
              The first day of the range is after the last.
            </p>
          ) : null}
          {query.isError && !reversed ? (
            <div
              role="alert"
              className="flex items-center gap-3 border-b px-4 py-3 text-sm text-destructive sm:px-6"
            >
              <p>{query.error.message}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : null}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4 sm:pl-6">Lecturer</TableHead>
                <TableHead>Period</TableHead>
                <TableHead className="text-right">Collected</TableHead>
                <TableHead className="text-right">To pay</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.payouts.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="pl-4 font-medium sm:pl-6">
                    {p.lecturerName}
                  </TableCell>
                  <TableCell>
                    {periodText(p.periodStart, p.periodEnd)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {money(p.grossCollected)}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {money(p.netPayable)}
                  </TableCell>
                  <TableCell>
                    <PayoutStatusBadge status={p.status} />
                  </TableCell>
                  <TableCell className="pr-4 text-right sm:pr-6">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setOpenId(p.id)}
                      aria-label={`Open payout for ${p.lecturerName}, ${periodText(p.periodStart, p.periodEnd)}`}
                    >
                      Open
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!data && !query.isError && !reversed ? (
                <TableRow>
                  <TableCell colSpan={6} className="p-4">
                    <Skeleton className="h-8 w-full" />
                  </TableCell>
                </TableRow>
              ) : null}
              {data && data.payouts.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="h-28 text-center text-muted-foreground"
                  >
                    {search || from || to
                      ? "No payouts match the search and dates."
                      : "No payouts here yet."}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm sm:px-6">
            <p className="text-muted-foreground">
              {range
                ? `Showing ${range.from}–${range.to} of ${range.total}`
                : data
                  ? "No payouts to show"
                  : ""}
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!data || page === 0}
                onClick={() => setPage((p) => p - 1)}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!data || page >= pageCount(total) - 1}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </Card>
      </div>

      <PayoutCreateDialog
        open={creating !== null}
        onOpenChange={(open) => (open ? undefined : setCreating(null))}
        balances={all}
        lecturerId={creating ?? ""}
        onCreated={(id, name) => {
          setNotice(`Draft created for ${name}.`)
          changeTab("draft")
          setOpenId(id)
        }}
      />
      <PayoutDetailSheet
        payoutId={openId}
        onClose={() => setOpenId(null)}
        onDone={setNotice}
      />
    </main>
  )
}
