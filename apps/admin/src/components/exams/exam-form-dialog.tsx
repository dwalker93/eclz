"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Checkbox } from "@workspace/ui/components/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Switch } from "@workspace/ui/components/switch"
import { ClipboardListIcon } from "lucide-react"

import { Field, SelectField, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { MAX_ATTEMPTS, MAX_TIME_LIMIT, TITLE_MAX, emptyExamDraft, validateExam } from "@/hooks/exams/exam-form"
import type { ExamDraft, ExamErrors } from "@/hooks/exams/exam-form"
import { modeLabels, scoringLabels, visibilityLabels } from "@/hooks/exams/exam-view"
import type { AttemptScoring, ExamMode, ResultsVisibility } from "@/hooks/exams/types"
import { useCreateExam } from "@/hooks/exams/use-exam-mutations"
import { useCourses } from "@/hooks/courses/use-courses"
import { useLecturers } from "@/hooks/lecturers/use-lecturers"
import { OrganizationDayStatus } from "@/components/organization/organization-day-gate"
import { useDaySubmitBlocked, useOrganizationDay } from "@/hooks/organization/use-organization-day"
import { useOrganization } from "@/hooks/organization/use-organization"
import { ApiError } from "@/lib/api-client"

const options = <T extends string>(labels: Record<T, string>) => (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }))

/** A draft exam: its lecturer, courses and either an online window or a paper's day and marks. Questions are added afterwards, to the draft. */
export function ExamFormDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: (message: string) => void }) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ClipboardListIcon className="size-4" aria-hidden="true" />
            Create exam
          </DialogTitle>
          <DialogDescription>It starts as a draft. Add its questions, then publish it.</DialogDescription>
        </DialogHeader>
        {open ? (
          <CreateForm
            onSaving={setSaving}
            onCancel={() => onOpenChange(false)}
            onDone={(message) => {
              onOpenChange(false)
              onDone(message)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function CreateForm({ onSaving, onCancel, onDone }: { onSaving: (saving: boolean) => void; onCancel: () => void; onDone: (message: string) => void }) {
  const create = useCreateExam()
  const lecturers = useLecturers()
  const courses = useCourses()
  const timeZone = useOrganization().data?.timezone ?? null
  const dayBlocked = useDaySubmitBlocked()
  const day = useOrganizationDay()
  const [draft, setDraft] = useState<ExamDraft>(emptyExamDraft)
  const [errors, setErrors] = useState<ExamErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [courseFilter, setCourseFilter] = useState("")
  const saving = create.isPending
  const online = draft.mode === "online_mcq"

  function change(patch: Partial<ExamDraft>, clear: (keyof ExamErrors)[] = []) {
    setDraft((d) => ({ ...d, ...patch }))
    setErrors((e) => {
      const next = { ...e }
      for (const key of clear) delete next[key]
      return next
    })
    setServerError(null)
  }

  const lecturerOptions = [{ value: "", label: "Choose a lecturer" }, ...(lecturers.data?.lecturers ?? []).map((l) => ({ value: l.id, label: l.fullName }))]
  const shownCourses = (courses.data ?? [])
    .filter((c) => c.status === "active")
    .filter((c) => `${c.name} ${c.branch.name}`.toLowerCase().includes(courseFilter.trim().toLowerCase()))

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const checked = validateExam(draft, timeZone)
    if (checked.errors) {
      setErrors(checked.errors)
      return
    }
    setErrors({})
    setServerError(null)
    onSaving(true)
    create.mutate(checked.body, {
      onSuccess: (r) => onDone(`Draft "${r.exam.title}" created. ${checked.body.mode === "online_mcq" ? "Add its questions, then publish it." : "Publish it when it is ready."}`),
      onError: (e) => setServerError(e instanceof ApiError ? e.message : "Could not create the exam."),
      onSettled: () => onSaving(false),
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Field id="exam-title" label="Title" required error={errors.title}>
        <Input
          id="exam-title"
          value={draft.title}
          onChange={(e) => change({ title: e.target.value }, ["title"])}
          disabled={saving}
          maxLength={TITLE_MAX + 50}
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={errors.title ? "exam-title-error" : undefined}
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field id="exam-lecturer" label="Lecturer" required error={errors.lecturerId}>
          <SelectField id="exam-lecturer" value={draft.lecturerId} options={lecturerOptions} disabled={saving} invalid={Boolean(errors.lecturerId)} onChange={(v) => change({ lecturerId: v }, ["lecturerId"])} />
          {lecturers.isError ? <p role="alert" className="text-xs text-destructive">Could not load the lecturers.</p> : null}
        </Field>
        <Field id="exam-mode" label="Kind" required>
          <SelectField id="exam-mode" value={draft.mode} options={options(modeLabels)} disabled={saving} onChange={(v) => change({ mode: (v || "online_mcq") as ExamMode }, ["opens", "closes", "examDate", "maxMarks", "maxAttempts", "timeLimit"])} />
        </Field>
      </div>

      <Field id="exam-courses" label="Courses" required error={errors.courseIds} hint={`${draft.courseIds.length} chosen. Students enrolled in any of them can take the exam.`}>
        <Input value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)} placeholder="Filter courses" aria-label="Filter courses" className="mb-2" disabled={saving} />
        <div id="exam-courses" role="group" aria-label="Courses" className="max-h-44 divide-y overflow-y-auto rounded-lg border">
          {courses.isError ? (
            <p role="alert" className="p-3 text-sm text-destructive">Could not load the courses.</p>
          ) : courses.isPending ? (
            <p className="p-3 text-sm text-muted-foreground">Loading courses…</p>
          ) : shownCourses.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">No course matches.</p>
          ) : (
            shownCourses.map((c) => (
              <Label key={c.id} className="flex w-full items-center gap-2 px-3 py-2 font-normal">
                <Checkbox
                  checked={draft.courseIds.includes(c.id)}
                  disabled={saving}
                  onCheckedChange={(checked) => change({ courseIds: checked ? [...draft.courseIds, c.id] : draft.courseIds.filter((x) => x !== c.id) }, ["courseIds"])}
                />
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium">{c.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{c.branch.name} · {c.subject.name}</span>
                </span>
              </Label>
            ))
          )}
        </div>
      </Field>

      {online ? (
        <>
          <p className="text-xs text-muted-foreground">Times are in the organization's time zone{timeZone ? ` (${timeZone})` : ""}.</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="exam-opens-day" label="Opens" required error={errors.opens}>
              <div className="flex gap-2">
                <Input id="exam-opens-day" type="date" value={draft.opensDay} onChange={(e) => change({ opensDay: e.target.value }, ["opens", "closes"])} disabled={saving} aria-label="Opens on" aria-invalid={errors.opens ? true : undefined} aria-describedby={errors.opens ? "exam-opens-day-error" : undefined} />
                <Input type="time" value={draft.opensTime} onChange={(e) => change({ opensTime: e.target.value }, ["opens", "closes"])} disabled={saving} aria-label="Opens at" aria-invalid={errors.opens ? true : undefined} />
              </div>
            </Field>
            <Field id="exam-closes-day" label="Closes" required error={errors.closes}>
              <div className="flex gap-2">
                <Input id="exam-closes-day" type="date" value={draft.closesDay} onChange={(e) => change({ closesDay: e.target.value }, ["closes"])} disabled={saving} aria-label="Closes on" aria-invalid={errors.closes ? true : undefined} aria-describedby={errors.closes ? "exam-closes-day-error" : undefined} />
                <Input type="time" value={draft.closesTime} onChange={(e) => change({ closesTime: e.target.value }, ["closes"])} disabled={saving} aria-label="Closes at" aria-invalid={errors.closes ? true : undefined} />
              </div>
            </Field>
            <Field id="exam-attempts" label="Attempts allowed" required error={errors.maxAttempts} hint={`1 to ${MAX_ATTEMPTS}, across all attached courses.`}>
              <Input id="exam-attempts" inputMode="numeric" value={draft.maxAttempts} onChange={(e) => change({ maxAttempts: e.target.value }, ["maxAttempts"])} disabled={saving} aria-invalid={errors.maxAttempts ? true : undefined} aria-describedby={errors.maxAttempts ? "exam-attempts-error" : undefined} />
            </Field>
            <Field id="exam-limit" label="Time limit (minutes)" error={errors.timeLimit} hint={`Empty means the whole window. Up to ${MAX_TIME_LIMIT}.`}>
              <Input id="exam-limit" inputMode="numeric" value={draft.timeLimit} onChange={(e) => change({ timeLimit: e.target.value }, ["timeLimit"])} disabled={saving} aria-invalid={errors.timeLimit ? true : undefined} aria-describedby={errors.timeLimit ? "exam-limit-error" : undefined} />
            </Field>
            <Field id="exam-scoring" label="Counted attempt">
              <SelectField id="exam-scoring" value={draft.attemptScoring} options={options(scoringLabels)} disabled={saving} onChange={(v) => change({ attemptScoring: (v || "best") as AttemptScoring })} />
            </Field>
            <Field id="exam-visibility" label="Results are shown">
              <SelectField id="exam-visibility" value={draft.resultsVisibility} options={options(visibilityLabels)} disabled={saving} onChange={(v) => change({ resultsVisibility: (v || "after_release") as ResultsVisibility })} />
            </Field>
          </div>
          <div className="flex flex-col gap-3 rounded-lg border p-3">
            <Label className="flex items-center justify-between gap-3 font-normal">
              <span className="flex flex-col"><span className="text-sm font-medium">Shuffle questions</span><span className="text-xs text-muted-foreground">Each student sees their own order.</span></span>
              <Switch checked={draft.shuffleQuestions} disabled={saving} onCheckedChange={(v) => change({ shuffleQuestions: v })} />
            </Label>
            <Label className="flex items-center justify-between gap-3 font-normal">
              <span className="flex flex-col"><span className="text-sm font-medium">Lock answers</span><span className="text-xs text-muted-foreground">An answer is final once chosen.</span></span>
              <Switch checked={draft.lockAnswers} disabled={saving} onCheckedChange={(v) => change({ lockAnswers: v })} />
            </Label>
          </div>
        </>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="exam-date" label="Day of the paper" required error={errors.examDate}>
            <Input id="exam-date" type="date" value={draft.examDate} onChange={(e) => change({ examDate: e.target.value }, ["examDate"])} disabled={saving} aria-invalid={errors.examDate ? true : undefined} aria-describedby={errors.examDate ? "exam-date-error" : undefined} />
          </Field>
          <Field id="exam-marks" label="Total marks" required error={errors.maxMarks}>
            <Input id="exam-marks" inputMode="decimal" value={draft.maxMarks} onChange={(e) => change({ maxMarks: e.target.value }, ["maxMarks"])} disabled={saving} aria-invalid={errors.maxMarks ? true : undefined} aria-describedby={errors.maxMarks ? "exam-marks-error" : undefined} />
          </Field>
          <Field id="exam-visibility-paper" label="Results are shown">
            <SelectField id="exam-visibility-paper" value={draft.resultsVisibility} options={options(visibilityLabels)} disabled={saving} onChange={(v) => change({ resultsVisibility: (v || "after_release") as ResultsVisibility })} />
          </Field>
        </div>
      )}

      <Field id="exam-weight" label="Weight" optional error={errors.weight} hint="Its share of an overall mark, if you use one.">
        <Input id="exam-weight" inputMode="decimal" value={draft.weight} onChange={(e) => change({ weight: e.target.value }, ["weight"])} disabled={saving} aria-invalid={errors.weight ? true : undefined} aria-describedby={errors.weight ? "exam-weight-error" : undefined} />
      </Field>

      {/* An online exam needs the organization's date; paper does not, so only an online draft shows why it cannot be created yet, and can retry. */}
      {online ? <OrganizationDayStatus day={day} /> : null}
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" disabled={saving || (online && dayBlocked)}>{saving ? "Creating…" : "Create draft"}</Button>
      </DialogFooter>
    </form>
  )
}
