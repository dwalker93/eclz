"use client"

import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Card } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Skeleton } from "@workspace/ui/components/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { PlusIcon, RefreshCwIcon, ShieldAlertIcon, XIcon } from "lucide-react"

import { ContentFormDialog } from "@/components/content/content-form-dialog"
import { ContentItemSheet } from "@/components/content/content-item-sheet"
import {
  ContentAccessBadge,
  ContentKindBadge,
  ContentStatusBadge,
} from "@/components/content/content-status-badge"
import {
  accessLabels,
  CONTENT_SEARCH_MAX,
  emptyFilters,
  isFiltered,
  kindLabels,
  pageCount,
  shownRange,
  statusLabels,
} from "@/hooks/content/content-view"
import type { ContentFilters } from "@/hooks/content/types"
import { useContentList, useContentOptions } from "@/hooks/content/use-content"
import { accessState, money } from "@/hooks/payouts/payout-view"

const labelled = (labels: Record<string, string>, all: string) => [
  { value: "all", label: all },
  ...Object.entries(labels).map(([value, label]) => ({ value, label })),
]

/** The content library: every recording, file and book the person may manage, from the server. An item is opened in a sheet. */
export function ContentLibraryDirectory() {
  const [filters, setFilters] = useState<ContentFilters>(emptyFilters)
  const [input, setInput] = useState("")
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const t = window.setTimeout(() => {
      setFilters((f) => (f.search === input.trim() ? f : { ...f, search: input.trim(), page: 0 }))
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const query = useContentList(filters)
  const options = useContentOptions()
  // Rows are shown only for an answer to the current question.
  const data = query.isPlaceholderData ? undefined : query.data
  const total = data?.total ?? 0
  const range = data ? shownRange(filters.page, data.items.length, total) : null
  const access = accessState(query.error) ?? accessState(options.error)

  // A page past the end (an item left the filter) falls back to the last one.
  useEffect(() => {
    if (data && filters.page > pageCount(data.total) - 1)
      setFilters((f) => ({ ...f, page: pageCount(data.total) - 1 }))
  }, [data, filters.page])

  const set = <K extends keyof ContentFilters>(key: K, value: ContentFilters[K]) =>
    setFilters((f) => ({ ...f, [key]: value, page: 0 }))

  const selects = [
    { key: "kind", label: "Kind", options: labelled(kindLabels, "All kinds") },
    { key: "accessType", label: "Access", options: labelled(accessLabels, "All access") },
    { key: "status", label: "Status", options: labelled(statusLabels, "All statuses") },
    {
      key: "lecturerId",
      label: "Lecturer",
      options: [
        { value: "all", label: "All lecturers" },
        ...(options.data?.lecturers.map((l) => ({ value: l.id, label: l.name })) ?? []),
      ],
    },
    {
      key: "branchId",
      label: "Branch",
      options: [
        { value: "all", label: "All branches" },
        ...(options.data?.branches.map((b) => ({ value: b.id, label: b.name })) ?? []),
      ],
    },
  ] as const

  const heading = (
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-semibold tracking-tight">Content Library</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Recordings and books. Publish an item, list it in branches and add it to courses.
      </p>
    </div>
  )

  if (access === "forbidden") {
    return (
      <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-6">
          {heading}
          <Card className="py-0">
            <div role="status" className="flex flex-col items-center gap-3 px-6 py-16 text-center">
              <ShieldAlertIcon className="size-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-base font-medium">You do not have permission</p>
              <p className="max-w-md text-sm text-muted-foreground">
                The content library needs the “manage content” permission.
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
          <Button onClick={() => setAdding(true)} disabled={!options.data}>
            <PlusIcon data-icon="inline-start" />
            Add content
          </Button>
        </div>

        {options.data && !options.data.storeOn ? (
          <p role="status" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
            The content store is switched off. Paid items and books are kept, but hidden until it is switched on.
          </p>
        ) : null}

        {notice ? (
          <div role="status" className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm">
            <span>{notice}</span>
            <Button variant="ghost" size="icon-xs" onClick={() => setNotice(null)} aria-label="Dismiss notice">
              <XIcon />
            </Button>
          </div>
        ) : null}

        <Card className="gap-0 py-0">
          <div className="flex flex-wrap items-end gap-3 border-b px-4 py-3 sm:px-6">
            <div className="flex min-w-48 flex-1 flex-col gap-1.5">
              <Label htmlFor="content-search">Search</Label>
              <Input
                id="content-search"
                type="search"
                value={input}
                maxLength={CONTENT_SEARCH_MAX}
                placeholder="Title or lecturer"
                onChange={(e) => setInput(e.target.value)}
              />
            </div>
            {selects.map((s) => (
              <Select
                key={s.key}
                items={[...s.options]}
                value={filters[s.key]}
                onValueChange={(v) => set(s.key, (v ?? "all") as never)}
              >
                <SelectTrigger aria-label={s.label} className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {s.options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ))}
            {isFiltered(filters) || input ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setInput("")
                  setFilters(emptyFilters)
                }}
              >
                Clear
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              disabled={query.isFetching}
              onClick={() => {
                void query.refetch()
                void options.refetch()
              }}
            >
              <RefreshCwIcon data-icon="inline-start" className={query.isFetching ? "animate-spin" : undefined} />
              Refresh
            </Button>
          </div>

          {[query, options].map((q, i) =>
            q.isError ? (
              <div key={i} role="alert" className="flex items-center gap-3 border-b px-4 py-3 text-sm text-destructive sm:px-6">
                <p>{q.error.message}</p>
                <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
                  Try again
                </Button>
              </div>
            ) : null
          )}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4 sm:pl-6">Title</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead>Access</TableHead>
                <TableHead>Branches</TableHead>
                <TableHead className="text-right">Courses</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.items.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="pl-4 sm:pl-6">
                    <span className="block font-medium">{i.title}</span>
                    <span className="block text-xs text-muted-foreground">{i.lecturerName}</span>
                  </TableCell>
                  <TableCell>
                    <ContentKindBadge kind={i.kind} />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <ContentAccessBadge accessType={i.accessType} />
                      {i.price ? <span className="text-xs tabular-nums">{money(i.price)}</span> : null}
                    </div>
                  </TableCell>
                  <TableCell>{i.branches.map((b) => b.name).join(", ") || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{i.courseCount}</TableCell>
                  <TableCell>
                    <ContentStatusBadge status={i.status} />
                  </TableCell>
                  <TableCell className="pr-4 text-right sm:pr-6">
                    <Button variant="ghost" size="sm" onClick={() => setOpenId(i.id)} aria-label={`Open ${i.title}`}>
                      Open
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!data && !query.isError ? (
                <TableRow>
                  <TableCell colSpan={7} className="p-4">
                    <Skeleton className="h-8 w-full" />
                  </TableCell>
                </TableRow>
              ) : null}
              {data && data.items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-28 text-center text-muted-foreground">
                    {isFiltered(filters) ? "No content matches the search and filters." : "No content yet."}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm sm:px-6">
            <p className="text-muted-foreground">
              {range ? `Showing ${range.from}–${range.to} of ${range.total}` : data ? "No content to show" : ""}
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!data || filters.page === 0}
                onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!data || filters.page >= pageCount(total) - 1}
                onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}
              >
                Next
              </Button>
            </div>
          </div>
        </Card>
      </div>

      {options.data ? (
        <>
          <ContentFormDialog
            open={adding}
            onOpenChange={setAdding}
            options={options.data}
            onSaved={(message, id) => {
              setNotice(message)
              setOpenId(id)
            }}
          />
          <ContentItemSheet itemId={openId} options={options.data} onClose={() => setOpenId(null)} onDone={setNotice} />
        </>
      ) : null}
    </main>
  )
}
