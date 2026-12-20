"use client"

import { useRef } from "react"
import type { ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { CheckIcon, ClipboardListIcon, ListChecksIcon, LockIcon, SendIcon, SettingsIcon, UsersIcon } from "lucide-react"

import { ExamModeBadge, ExamStatusBadge } from "@/components/exams/exam-status-badge"
import { coursesText, examActions, scoringLabels, visibilityLabels, whenText } from "@/hooks/exams/exam-view"
import type { ExamDetail, ExamRow } from "@/hooks/exams/types"
import { useExamDetail } from "@/hooks/exams/use-exams"
import { useOrganization } from "@/hooks/organization/use-organization"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate } from "@/lib/students-data"

const yesNo = (v: boolean) => (v ? "Yes" : "No")

/**
 * One exam in full: the row the register holds, then its settings, questions and the attempt and result summaries from the server. The sheet keeps the
 * exam it was opened with, so a change that moves the exam to another tab does not close it. The buttons follow the exam's standing: a draft online exam
 * has its questions edited and is published, a published exam is closed, and a closed one has none.
 */
export function ExamDetailSheet({
  exam,
  open,
  onOpenChange,
  onEditQuestions,
  onPublish,
  onClose,
}: {
  exam: ExamRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEditQuestions: (detail: ExamDetail) => void
  onPublish: (exam: ExamRow) => void
  onClose: (exam: ExamRow) => void
}) {
  const headerRef = useRef<HTMLDivElement>(null)
  const timeZone = useOrganization().data?.timezone ?? null
  const detail = useExamDetail(open && exam ? exam.id : null)
  const d = detail.data && exam && detail.data.exam.id === exam.id ? detail.data : undefined
  // Once the server's own copy has loaded it is the source of the standing: the row may be older than a change just made.
  const shown = d ? d.exam : exam
  const actions = shown ? examActions(shown.status, shown.mode, shown.questionCount) : null

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" initialFocus={headerRef} className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {shown ? (
          <>
            <SheetHeader ref={headerRef} tabIndex={-1} className="border-b p-6 pr-14 outline-none">
              <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                <ClipboardListIcon className="size-5" aria-hidden="true" />
                {shown.title}
              </SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-2">
                <ExamStatusBadge status={shown.status} />
                <ExamModeBadge mode={shown.mode} />
                <span>{shown.lecturerName}</span>
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <Section icon={<ClipboardListIcon />} title="Exam">
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                  <Item label={shown.mode === "paper" ? "Day of the paper" : "Window"} value={whenText(shown, timeZone, formatDisplayDate)} />
                  <Item label="Total marks" value={shown.maxMarks ?? (shown.mode === "online_mcq" ? "Set when published" : "Not set")} />
                  <Item label="Lecturer" value={shown.lecturerName} />
                  <Item label="Questions" value={shown.mode === "paper" ? "None (marked on paper)" : String(shown.questionCount)} />
                  <div className="sm:col-span-2">
                    <Item
                      label="Courses"
                      value={
                        shown.courses.length === 0 ? (
                          coursesText([])
                        ) : (
                          <ul className="flex flex-col gap-0.5">
                            {shown.courses.map((c) => (
                              <li key={c.id}>
                                {c.name} <span className="text-muted-foreground">· {c.branchName}</span>
                              </li>
                            ))}
                          </ul>
                        )
                      }
                    />
                  </div>
                </dl>
              </Section>

              {detail.isError && !d ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
                  <span>{detail.error instanceof ApiError ? detail.error.message : "Could not load the exam."}</span>
                  <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>
                    Try again
                  </Button>
                </div>
              ) : !d ? (
                <div role="status" className="flex flex-col gap-2">
                  <span className="sr-only">Loading the questions and results…</span>
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              ) : (
                <>
                  {shown.mode === "online_mcq" ? (
                    <Section icon={<SettingsIcon />} title="Settings">
                      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                        <Item label="Time limit" value={d.settings.timeLimitMinutes ? `${d.settings.timeLimitMinutes} minutes` : "The whole window"} />
                        <Item label="Attempts allowed" value={String(d.settings.maxAttempts ?? "")} />
                        <Item label="Counted attempt" value={scoringLabels[d.settings.attemptScoring]} />
                        <Item label="Results are shown" value={visibilityLabels[d.settings.resultsVisibility]} />
                        <Item label="Shuffle questions" value={yesNo(d.settings.shuffleQuestions)} />
                        <Item label="Lock answers" value={yesNo(d.settings.lockAnswers)} />
                        {d.settings.weight ? <Item label="Weight" value={d.settings.weight} /> : null}
                      </dl>
                    </Section>
                  ) : (
                    <Section icon={<SettingsIcon />} title="Settings">
                      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                        <Item label="Results are shown" value={visibilityLabels[d.settings.resultsVisibility]} />
                        {d.settings.weight ? <Item label="Weight" value={d.settings.weight} /> : null}
                      </dl>
                    </Section>
                  )}

                  {shown.mode === "online_mcq" ? <QuestionsSection detail={d} /> : null}

                  <Section icon={<UsersIcon />} title="Attempts and results">
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-3">
                      {shown.mode === "online_mcq" ? (
                        <>
                          <Item label="Attempts" value={String(d.attempts.total)} />
                          <Item label="Students" value={String(d.attempts.students)} />
                          <Item label="Running" value={String(d.attempts.inProgress)} />
                          <Item label="Submitted" value={String(d.attempts.submitted)} />
                          <Item label="Timed out" value={String(d.attempts.expired)} />
                        </>
                      ) : null}
                      <Item label="Results" value={String(d.results.count)} />
                      <Item label="Released" value={String(d.results.released)} />
                      <Item label="Average" value={d.results.average ?? "None yet"} />
                      <Item label="Highest" value={d.results.highest ?? "None yet"} />
                    </dl>
                    <p className="text-xs text-muted-foreground">Counts include only the attempts and results you may see.</p>
                  </Section>

                  {actions && (actions.editQuestions || actions.publish || actions.close) ? (
                    <div className="flex flex-col gap-3 border-t pt-4">
                      {shown.status === "draft" && shown.mode === "online_mcq" && shown.questionCount === 0 ? (
                        <p className="text-xs text-muted-foreground">Add at least one question before publishing.</p>
                      ) : null}
                      <div className="flex flex-wrap justify-end gap-2">
                        {actions.editQuestions ? (
                          <Button variant="outline" onClick={() => onEditQuestions(d)}>
                            <ListChecksIcon data-icon="inline-start" />
                            {shown.questionCount === 0 ? "Add questions" : "Edit questions"}
                          </Button>
                        ) : null}
                        {actions.publish ? (
                          <Button onClick={() => onPublish(shown)}>
                            <SendIcon data-icon="inline-start" />
                            Publish
                          </Button>
                        ) : null}
                        {actions.close ? (
                          <Button variant="destructive" onClick={() => onClose(shown)}>
                            <LockIcon data-icon="inline-start" />
                            Close exam
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function QuestionsSection({ detail }: { detail: ExamDetail }) {
  return (
    <Section icon={<ListChecksIcon />} title="Questions">
      {detail.questions.length === 0 ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">No questions yet.</p>
      ) : (
        <>
          <ol className="flex flex-col divide-y rounded-lg border">
            {detail.questions.map((q) => (
              <li key={q.id} className="flex flex-col gap-2 px-4 py-3 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <span className="font-medium">
                    {q.position}. {q.body}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{q.marks} marks</span>
                </div>
                <ul className="flex flex-col gap-1 text-sm">
                  {q.options.map((o) => (
                    <li key={o.key} className={o.isCorrect ? "flex items-center gap-2 font-medium" : "flex items-center gap-2 text-muted-foreground"}>
                      <span className="w-5 text-xs">{o.key}.</span>
                      <span>{o.body}</span>
                      {o.isCorrect ? (
                        <>
                          <CheckIcon className="size-3.5 text-emerald-600" aria-hidden="true" />
                          <span className="sr-only">(correct)</span>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {q.explanation ? <p className="text-xs text-muted-foreground">Explanation: {q.explanation}</p> : null}
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted-foreground">
            {detail.questions[0]?.frozen ? "These questions were frozen when the exam was published." : "These are the questions as they stand in the bank now. They are frozen when the exam is published."}
          </p>
        </>
      )}
    </Section>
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
