"use client"

import { useEffect, useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem } from "@workspace/ui/components/pagination"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { ChevronLeftIcon, ChevronRightIcon, HeartHandshakeIcon, InfoIcon, RefreshCwIcon, SearchIcon, TriangleAlertIcon, XIcon } from "lucide-react"

import { ChangePhoneDialog, ResetGuardianPasswordDialog, UnlinkGuardianDialog } from "@/components/guardians/guardian-action-dialogs"
import { GuardianDetailSheet } from "@/components/guardians/guardian-detail-sheet"
import { GuardianEditDialog } from "@/components/guardians/guardian-edit-dialog"
import { useBranches } from "@/hooks/branches/use-branches"
import { clampPage, pageCount, shownRange } from "@/hooks/exams/exam-view"
import { ALL, GUARDIAN_PAGE_SIZE, formatPhone, hasActiveFilters, loginText, studentsText } from "@/hooks/guardians/guardians-view"
import type { GuardianDetail, GuardianRow, LinkFilter, LoginFilter } from "@/hooks/guardians/types"
import { useGuardians } from "@/hooks/guardians/use-guardians"
import { useOrganization } from "@/hooks/organization/use-organization"
import { branchFilterOptions, formatInstant } from "@/hooks/payments/payment-view"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"

type Guardian = GuardianDetail["guardian"]
type Dialog =
  | { kind: "edit"; guardian: Guardian }
  | { kind: "phone"; guardian: Guardian }
  | { kind: "reset"; guardian: Guardian }
  | { kind: "unlink"; guardian: Guardian; student: GuardianDetail["students"][number] }

const linkOptions = [
  { value: ALL, label: "Any link" },
  { value: "linked", label: "Linked to a student" },
  { value: "unlinked", label: "Not linked" },
]
const loginOptions = [
  { value: ALL, label: "Any login" },
  { value: "with", label: "With a login" },
  { value: "without", label: "Without a login" },
]

/**
 * Guardians: the register of parents with the students each is linked to. A guardian is created by linking one to a student (on the Students screen), so
 * this screen only reads and changes the ones that exist. What a viewer sees follows the branches they manage.
 */
export function GuardianDirectory() {
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [branch, setBranch] = useState(ALL)
  const [link, setLink] = useState<LinkFilter>("all")
  const [login, setLogin] = useState<LoginFilter>("all")
  const [page, setPage] = useState(0)
  // The open guardian is a copy of the row it was opened from, so a refresh that moves the row does not close the sheet under the reader.
  const [selected, setSelected] = useState<GuardianRow | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const timeZone = useOrganization().data?.timezone ?? null
  const branches = useBranches()

  // Wait for a pause in typing before asking the server.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const query = useGuardians({ page, search, branch, link, login })

  // Rows of another page or filter are never shown while the right ones load.
  const settled = query.data !== undefined && !query.isPlaceholderData
  const rows = settled ? query.data!.guardians : null
  const total = settled ? query.data!.total : 0
  const totalPages = pageCount(total, GUARDIAN_PAGE_SIZE)
  const currentPage = Math.min(page, totalPages - 1) + 1

  // A page past the end (a filter narrowed the list) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total, GUARDIAN_PAGE_SIZE)) setPage(clampPage(page, total, GUARDIAN_PAGE_SIZE))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({ currentPage, totalPages, paginationItemsToDisplay: 5 })
  const anyFilter = hasActiveFilters({ search, branch, link, login })
  const listError = query.error ? (query.error instanceof ApiError ? query.error.message : "Could not load the guardians.") : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total, GUARDIAN_PAGE_SIZE) : null
  const branchOptions = branchFilterOptions(branches.data)
  const at = (iso: string | null) => (iso ? formatInstant(iso, timeZone) : "Never")

  function clearFilters() {
    setInput("")
    setSearch("")
    setBranch(ALL)
    setLink("all")
    setLogin("all")
    setPage(0)
  }

  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null)
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Guardians</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">Parents and the students they are linked to. Add a guardian from a student&apos;s record. Changes here are recorded in the audit trail.</p>
        </div>

        {notice && selected === null ? (
          <div role="status" className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm">
            <div className="flex items-start gap-2">
              <InfoIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>{notice}</span>
            </div>
            <Button variant="ghost" size="icon-xs" onClick={() => setNotice(null)} aria-label="Dismiss notice">
              <XIcon />
            </Button>
          </div>
        ) : null}

        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-col gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <CardTitle>Guardians</CardTitle>
                <CardDescription>Only guardians of students in branches you manage are listed.</CardDescription>
              </div>
              <Button variant="ghost" size="sm" onClick={() => void query.refetch()} disabled={busy}>
                <RefreshCwIcon data-icon="inline-start" className={busy ? "animate-spin" : undefined} />
                {busy ? "Refreshing" : "Refresh"}
              </Button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Name or phone" aria-label="Search guardians" maxLength={100} className="pl-8" />
              </div>
              <FilterSelect label="Filter by branch" value={branch} options={branchOptions} onChange={(v) => { setBranch(v); setPage(0) }} />
              <FilterSelect label="Filter by link" value={link} options={linkOptions} onChange={(v) => { setLink(v as LinkFilter); setPage(0) }} />
              <FilterSelect label="Filter by login" value={login} options={loginOptions} onChange={(v) => { setLogin(v as LoginFilter); setPage(0) }} />
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">{settled ? `${total} ${total === 1 ? "guardian matches" : "guardians match"} the current filters.` : listError ? "The guardians could not be loaded." : "Loading guardians…"}</p>
              <Button variant="outline" size="sm" onClick={clearFilters} disabled={!anyFilter && input.length === 0}>
                Reset
              </Button>
            </div>
          </CardHeader>

          {listError ? (
            <div role="alert" className="flex items-center gap-3 border-b px-4 py-3 text-sm text-destructive sm:px-6">
              <p>{listError}</p>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                Try again
              </Button>
            </div>
          ) : null}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">Guardian</TableHead>
                <TableHead className="text-muted-foreground">Students</TableHead>
                <TableHead className="text-muted-foreground">Login</TableHead>
                <TableHead className="text-muted-foreground">Last signed in</TableHead>
                <TableHead className="w-24 pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody aria-busy={busy}>
              {!settled && !listError ? (
                <GuardiansTableSkeleton />
              ) : rows && rows.length > 0 ? (
                rows.map((g) => (
                  <TableRow key={g.id}>
                    <TableCell className="py-3 pl-4 sm:pl-6">
                      <button type="button" onClick={() => { setNotice(null); setSelected(g) }} className="flex flex-col text-left focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                        <span className="font-medium text-card-foreground hover:underline">{g.fullName}</span>
                        <span className="text-xs text-muted-foreground">{formatPhone(g.phone)}</span>
                      </button>
                    </TableCell>
                    <TableCell className="text-sm">
                      <div className="flex flex-col">
                        <span>{g.students.length > 0 ? g.students.map((s) => s.fullName).join(", ") : "–"}</span>
                        <span className="text-xs text-muted-foreground">{studentsText(g)}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={g.hasLogin ? "secondary" : "outline"}>{loginText(g)}</Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{g.hasLogin ? at(g.lastLoginAt) : "–"}</TableCell>
                    <TableCell className="pr-4 text-right sm:pr-6">
                      <Button variant="ghost" size="sm" onClick={() => { setNotice(null); setSelected(g) }} aria-label={`Manage ${g.fullName}`}>
                        Manage
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={5} className="h-64 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        {listError ? <TriangleAlertIcon className="size-5" aria-hidden="true" /> : <HeartHandshakeIcon className="size-5" aria-hidden="true" />}
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">{listError ? "The guardians could not be loaded" : "No guardians"}</p>
                        <p className="text-sm text-muted-foreground">{listError ? "Use Try again above once the problem is fixed." : anyFilter ? "Try different filters." : "A guardian appears here once one is linked to a student."}</p>
                      </div>
                      {anyFilter && !listError ? (
                        <Button variant="outline" size="sm" onClick={clearFilters}>
                          Clear filters
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-6">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {listError ? (
                "The guardians could not be loaded"
              ) : range ? (
                <>
                  Showing <span className="tabular-nums">{range.from}–{range.to}</span> of <span className="tabular-nums">{range.total}</span> guardians
                </>
              ) : (
                "No guardians to show"
              )}
            </p>

            <Pagination className="mx-0 w-auto justify-start sm:justify-end">
              <PaginationContent>
                <PaginationItem>
                  <Button variant="ghost" size="sm" onClick={() => setPage(Math.max(0, currentPage - 2))} disabled={currentPage === 1 || busy} aria-label="Go to previous page">
                    <ChevronLeftIcon aria-hidden="true" />
                    Previous
                  </Button>
                </PaginationItem>
                {showLeftEllipsis ? (
                  <PaginationItem>
                    <PaginationEllipsis />
                  </PaginationItem>
                ) : null}
                {pages.map((pageNumber) => {
                  const isActive = pageNumber === currentPage
                  return (
                    <PaginationItem key={pageNumber}>
                      <Button variant={isActive ? "outline" : "ghost"} size="icon-sm" onClick={() => setPage(pageNumber - 1)} disabled={busy} aria-current={isActive ? "page" : undefined} aria-label={`Go to page ${pageNumber}`}>
                        {pageNumber}
                      </Button>
                    </PaginationItem>
                  )
                })}
                {showRightEllipsis ? (
                  <PaginationItem>
                    <PaginationEllipsis />
                  </PaginationItem>
                ) : null}
                <PaginationItem>
                  <Button variant="ghost" size="sm" onClick={() => setPage(currentPage)} disabled={currentPage === totalPages || busy} aria-label="Go to next page">
                    Next
                    <ChevronRightIcon aria-hidden="true" />
                  </Button>
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          </div>
        </Card>
      </div>

      <GuardianDetailSheet
        row={selected}
        notice={notice}
        onDismissNotice={() => setNotice(null)}
        open={selected !== null && dialog === null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        onEdit={(guardian) => setDialog({ kind: "edit", guardian })}
        onPhone={(guardian) => setDialog({ kind: "phone", guardian })}
        onReset={(guardian) => setDialog({ kind: "reset", guardian })}
        onUnlink={(guardian, student) => setDialog({ kind: "unlink", guardian, student })}
      />

      <GuardianEditDialog guardian={dialog?.kind === "edit" ? dialog.guardian : null} open={dialog?.kind === "edit"} onOpenChange={closeDialog} onDone={setNotice} />
      <ChangePhoneDialog guardian={dialog?.kind === "phone" ? dialog.guardian : null} open={dialog?.kind === "phone"} onOpenChange={closeDialog} onDone={setNotice} />
      <ResetGuardianPasswordDialog guardian={dialog?.kind === "reset" ? dialog.guardian : null} open={dialog?.kind === "reset"} onOpenChange={closeDialog} onDone={setNotice} />
      <UnlinkGuardianDialog
        target={dialog?.kind === "unlink" ? { guardianId: dialog.guardian.id, guardianName: dialog.guardian.fullName, studentId: dialog.student.id, studentName: dialog.student.fullName } : null}
        open={dialog?.kind === "unlink"}
        onOpenChange={closeDialog}
        onDone={setNotice}
      />
    </main>
  )
}

function FilterSelect({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }) {
  return (
    <Select items={options} value={value} onValueChange={(v) => onChange(v ?? ALL)}>
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function GuardiansTableSkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6"><Skeleton className="h-3.5 w-40" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-36" /></TableCell>
          <TableCell><Skeleton className="h-5 w-16 rounded-full" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-28" /></TableCell>
          <TableCell className="pr-4 sm:pr-6"><Skeleton className="ml-auto h-7 w-16 rounded-md" /></TableCell>
        </TableRow>
      ))}
    </>
  )
}
