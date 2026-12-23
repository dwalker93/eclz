"use client"

import { useRef } from "react"
import type { ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { CheckIcon, ClipboardListIcon, HistoryIcon, ListChecksIcon, PencilIcon, UserIcon, WrenchIcon, XIcon } from "lucide-react"

import { ResultSourceBadge, ResultStateBadge } from "@/components/results/result-status-badge"
import { canOverride, currentRow, marksText } from "@/hooks/results/results-view"
import type { ResultDetail, RosterExam, RosterRow } from "@/hooks/results/types"
import { useResultDetail } from "@/hooks/results/use-results"
import { readSinceOpened } from "@/hooks/detail-read"
import { useOrganization } from "@/hooks/organization/use-organization"
import { formatInstant } from "@/hooks/payments/payment-view"
import { ApiError } from "@/lib/api-client"

/**
 * One student's result in full: the marks, every attempt and which one counts, the answers of that attempt, and the changes made after release. The
 * sheet keeps the row it was opened with, so a refresh that moves the row does not close it.
 */
export function ResultDetailSheet({
  exam,
  row,
  open,
  onOpenChange,
  onEnterMarks,
  onOverride,
}: {
  exam: RosterExam | null
  row: RosterRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEnterMarks: (row: RosterRow) => void
  onOverride: (detail: ResultDetail) => void
}) {
  const headerRef = useRef<HTMLDivElement>(null)
  const timeZone = useOrganization().data?.timezone ?? null
  const detail = useResultDetail(open && exam && row ? exam.id : null, open && row ? row.studentId : null)
  const read = readSinceOpened(detail)
  const d = read && row && read.student.id === row.studentId ? read : undefined
  // The header, the gates and the marks form follow the result as read for this opening, not the register row the sheet was opened from. Until that
  // read succeeds the row stands and nothing can be edited: a copy kept from earlier may be older than the row.
  const now = row ? currentRow(row, d) : null

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" initialFocus={headerRef} className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {exam && row ? (
          <>
            <SheetHeader ref={headerRef} tabIndex={-1} className="border-b p-6 pr-14 outline-none">
              <SheetTitle className="flex items-center gap-2 text-lg">
                <UserIcon className="size-5" aria-hidden="true" />
                {row.name}
              </SheetTitle>
              <SheetDescription>
                {row.studentNo} · {row.courseName} · {row.branchName} · {exam.title}
              </SheetDescription>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-sm font-medium tabular-nums">{marksText(now!.marks, exam.maxMarks)}</span>
                <ResultStateBadge state={now!.state} />
                <ResultSourceBadge source={now!.source} />
              </div>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              {detail.isError && !d ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
                  <span>{detail.error instanceof ApiError ? detail.error.message : "Could not load the result."}</span>
                  <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>
                    Try again
                  </Button>
                </div>
              ) : !d ? (
                <div role="status" className="flex flex-col gap-2">
                  <span className="sr-only">Loading the result…</span>
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              ) : (
                <>
                  {d.result ? (
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                      <Item label="Marks" value={marksText(d.result.marks, exam.maxMarks)} />
                      <Item label="Grade" value={d.result.grade ?? "–"} />
                      <Item label="Remarks" value={d.result.remarks ?? "–"} />
                      <Item label="Last changed" value={formatInstant(d.result.updatedAt, timeZone)} />
                      <Item label="Released" value={d.result.releasedAt ? formatInstant(d.result.releasedAt, timeZone) : "Not yet"} />
                    </dl>
                  ) : (
                    <p className="rounded-lg border p-4 text-sm text-muted-foreground">
                      {exam.mode === "paper" ? "No marks have been entered for this student yet." : "This student has no result yet."}
                    </p>
                  )}

                  {exam.mode === "online_mcq" ? (
                    <>
                      <Section icon={<ClipboardListIcon />} title="Attempts">
                        {d.attempts.length === 0 ? (
                          <p className="text-sm text-muted-foreground">This student has not attempted the exam.</p>
                        ) : (
                          <ul className="flex flex-col divide-y rounded-lg border">
                            {d.attempts.map((a) => (
                              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                                <div className="flex flex-col gap-0.5">
                                  <span className="font-medium">
                                    Attempt {a.attemptNo}
                                    {a.counted ? <span className="ml-2 text-xs font-normal text-emerald-700 dark:text-emerald-400">counts</span> : null}
                                  </span>
                                  <span className="text-xs text-muted-foreground">
                                    Started {formatInstant(a.startedAt, timeZone)}
                                    {a.submittedAt ? ` · submitted ${formatInstant(a.submittedAt, timeZone)}` : ""}
                                  </span>
                                </div>
                                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                                  <span className="capitalize">{a.status.replace("_", " ")}</span>
                                  <span className="text-sm font-medium tabular-nums text-foreground">{a.score ?? "–"}</span>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </Section>

                      {d.answers.length > 0 ? (
                        <Section icon={<ListChecksIcon />} title="Answers of the counted attempt">
                          <ol className="flex flex-col gap-3">
                            {d.answers.map((a) => (
                              <li key={a.position} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
                                <div className="flex items-start justify-between gap-3">
                                  <span className="whitespace-pre-wrap break-words font-medium">
                                    {a.position}. {a.body}
                                  </span>
                                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                    {a.awarded ?? "0"} / {a.marks}
                                  </span>
                                </div>
                                <ul className="flex flex-col gap-1 text-xs">
                                  {a.options.map((o) => (
                                    <li key={o.key} className="flex items-center gap-2">
                                      <span className="w-4 shrink-0 text-muted-foreground">{o.key}.</span>
                                      <span className={o.isCorrect ? "font-medium" : "text-muted-foreground"}>{o.body}</span>
                                      {o.isCorrect ? (
                                        <>
                                          <CheckIcon className="size-3.5 text-emerald-600" aria-hidden="true" />
                                          <span className="sr-only">(correct)</span>
                                        </>
                                      ) : null}
                                      {a.selected === o.key ? (
                                        <span className={a.isCorrect ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}>
                                          {a.isCorrect ? "chosen" : "chosen, wrong"}
                                        </span>
                                      ) : null}
                                    </li>
                                  ))}
                                </ul>
                                {a.selected === null ? (
                                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                                    <XIcon className="size-3.5" aria-hidden="true" />
                                    Left blank
                                  </span>
                                ) : null}
                              </li>
                            ))}
                          </ol>
                        </Section>
                      ) : null}
                    </>
                  ) : null}

                  <Section icon={<HistoryIcon />} title="Changes after release">
                    {d.history.length === 0 ? (
                      <p className="text-sm text-muted-foreground">This result has not been changed since release.</p>
                    ) : (
                      <ul className="flex flex-col divide-y rounded-lg border">
                        {d.history.map((h, i) => (
                          <li key={i} className="flex flex-col gap-0.5 px-4 py-2.5 text-sm">
                            <span className="font-medium tabular-nums">
                              {h.before?.marks ?? "–"} → {h.after?.marks ?? "–"}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {h.actor ?? "System"} · {formatInstant(h.at, timeZone)}
                              {h.reason ? ` · ${h.reason}` : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Section>

                  <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                    {exam.mode === "paper" && exam.status !== "draft" ? (
                      <Button variant="outline" onClick={() => onEnterMarks(now!)}>
                        <PencilIcon data-icon="inline-start" />
                        {d.result ? "Edit marks" : "Enter marks"}
                      </Button>
                    ) : null}
                    {canOverride(exam, now!.state) ? (
                      <Button variant="outline" onClick={() => onOverride(d)}>
                        <WrenchIcon data-icon="inline-start" />
                        Change result
                      </Button>
                    ) : null}
                  </div>
                </>
              )}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold [&>svg]:size-4 [&>svg]:text-muted-foreground">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  )
}

function Item({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{value}</dd>
    </div>
  )
}
