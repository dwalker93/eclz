"use client"

import { useRef } from "react"
import type { ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { CheckIcon, CircleHelpIcon, ClipboardListIcon, InfoIcon, PencilIcon } from "lucide-react"

import { StoredImage } from "@/components/files/stored-image"

import { ExamModeBadge, ExamStatusBadge } from "@/components/exams/exam-status-badge"
import { usedText } from "@/hooks/question-bank/bank-view"
import type { BankDetail, BankRow } from "@/hooks/question-bank/types"
import { useQuestionDetail } from "@/hooks/question-bank/use-bank"
import { readSinceOpened } from "@/hooks/detail-read"
import { useOrganization } from "@/hooks/organization/use-organization"
import { formatInstant } from "@/hooks/payments/payment-view"
import { ApiError } from "@/lib/api-client"

/**
 * One question in full: the options with the right one marked, the explanation, and the exams that hold it. The sheet keeps the row it was opened
 * with, so a refresh that moves the row does not close it. Editing changes the bank and the draft exams that hold the question; a published exam
 * keeps its frozen copy (G4).
 */
export function QuestionDetailSheet({
  question,
  open,
  onOpenChange,
  onEdit,
}: {
  question: BankRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEdit: (detail: BankDetail) => void
}) {
  const headerRef = useRef<HTMLDivElement>(null)
  const timeZone = useOrganization().data?.timezone ?? null
  const detail = useQuestionDetail(open && question ? question.id : null)
  const read = readSinceOpened(detail)
  const d = read && question && read.question.id === question.id ? read : undefined
  // The detail once it has been read for this opening, so an edit shows at once; until then, or if that read fails, the row it was opened with (a copy
  // kept from earlier may be older than the row, and is not edited from).
  const marks = d ? d.question.defaultMarks : question?.defaultMarks
  const used = d ? d.exams.length : question?.usedInExams ?? 0

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" initialFocus={headerRef} className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {question ? (
          <>
            <SheetHeader ref={headerRef} tabIndex={-1} className="border-b p-6 pr-14 outline-none">
              <SheetTitle className="flex items-start gap-2 text-lg">
                <CircleHelpIcon className="mt-1 size-5 shrink-0" aria-hidden="true" />
                <span className="whitespace-pre-wrap break-words">{d ? d.question.body : question.body}</span>
              </SheetTitle>
              <SheetDescription>
                {question.lecturerName} · {marks} {Number(marks) === 1 ? "mark" : "marks"} · {usedText(used)}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              {detail.isError && !d ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
                  <span>{detail.error instanceof ApiError ? detail.error.message : "Could not load the question."}</span>
                  <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>
                    Try again
                  </Button>
                </div>
              ) : !d ? (
                <div role="status" className="flex flex-col gap-2">
                  <span className="sr-only">Loading the options…</span>
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              ) : (
                <>
                  <Section icon={<CircleHelpIcon />} title="Options">
                    <ul className="flex flex-col divide-y rounded-lg border">
                      {d.question.options.map((o) => (
                        <li key={o.key} className={o.isCorrect ? "flex items-start gap-3 px-4 py-2.5 text-sm font-medium" : "flex items-start gap-3 px-4 py-2.5 text-sm text-muted-foreground"}>
                          <span className="w-5 shrink-0 text-xs">{o.key}.</span>
                          <span className="flex-1 whitespace-pre-wrap break-words">{o.body}</span>
                          {o.isCorrect ? (
                            <>
                              <CheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden="true" />
                              <span className="sr-only">(correct)</span>
                            </>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    {d.question.explanation ? <p className="text-sm text-muted-foreground">Explanation: {d.question.explanation}</p> : null}
                    {d.question.imageFileId ? <StoredImage path={`/admin/questions/${d.question.id}/image`} alt="Image of this question" /> : null}
                  </Section>

                  <Section icon={<ClipboardListIcon />} title="Used in">
                    {d.exams.length === 0 ? (
                      <p className="rounded-lg border p-4 text-sm text-muted-foreground">No exam holds this question yet.</p>
                    ) : (
                      <ul className="flex flex-col divide-y rounded-lg border">
                        {d.exams.map((e) => (
                          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                            <div className="flex flex-col gap-0.5">
                              <span className="font-medium">{e.title}</span>
                              <span className="text-xs text-muted-foreground">
                                {e.marks} marks · {e.frozen ? "frozen copy" : "follows the bank"}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <ExamModeBadge mode={e.mode} />
                              <ExamStatusBadge status={e.status} />
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="flex items-start gap-2 text-xs text-muted-foreground">
                      <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      <span>Editing this question changes it in the draft exams above. A published or closed exam keeps the copy it froze when it was published.</span>
                    </div>
                  </Section>

                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <Item label="Lecturer" value={d.question.lecturerName} />
                    <Item label="Added" value={formatInstant(d.question.createdAt, timeZone)} />
                  </dl>

                  <div className="flex justify-end border-t pt-4">
                    <Button variant="outline" onClick={() => onEdit(d)}>
                      <PencilIcon data-icon="inline-start" />
                      Edit question
                    </Button>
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
