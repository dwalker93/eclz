"use client"

import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { CoinsIcon } from "lucide-react"

import {
  Field,
  SelectField,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { OrganizationDayGate } from "@/components/organization/organization-day-gate"
import {
  coursesOfLecturer,
  emptyForm,
  formFromRule,
  toCreateInput,
  validateForm,
  type CommissionRuleForm,
  type CommissionRuleFormErrors,
} from "@/hooks/commission-rules/commission-rule-form"
import {
  calcTypeHints,
  calcTypeOptions,
  scopeHints,
  scopeKindOf,
  scopeOptions,
} from "@/hooks/commission-rules/commission-rule-view"
import type {
  CommissionRuleRow,
  CommissionScopeKind,
} from "@/hooks/commission-rules/types"
import { useCreateCommissionRule } from "@/hooks/commission-rules/use-commission-rule-mutations"
import { useCourses } from "@/hooks/courses/use-courses"
import { useGradeLevels } from "@/hooks/grade-levels/use-grade-levels"
import { useLecturers } from "@/hooks/lecturers/use-lecturers"
import { useDaySubmitBlocked } from "@/hooks/organization/use-organization-day"
import { useSubjects } from "@/hooks/subjects/use-subjects"
import { ApiError } from "@/lib/api-client"

type CommissionRuleFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** A rule to add the next rate for: its lecturer, scope and calculation are filled in. Null for a blank form. */
  basedOn: CommissionRuleRow | null
  /** Told what happened: the rule was added, and any warnings the server gave about it. */
  onSaved: (message: string) => void
}

/** The add dialog: a save in flight cannot be dismissed, and the body is mounted only while open so every opening starts fresh. */
export function CommissionRuleFormDialog({
  open,
  onOpenChange,
  basedOn,
  onSaved,
}: CommissionRuleFormDialogProps) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CoinsIcon className="size-4" aria-hidden="true" />
            {basedOn ? "Add a new rate" : "Add commission rule"}
          </DialogTitle>
          <DialogDescription>
            {basedOn
              ? `A new rate for ${basedOn.lecturerName}'s rule. A rate is never edited: end the current rule, then add the new one from the day it ends.`
              : "What the institute keeps from a lecturer's fees. Rules are never edited afterwards: end the rule and add a new one."}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <OrganizationDayGate>
            {(today) => (
              <RuleForm
                today={today}
                basedOn={basedOn}
                onSaving={setSaving}
                onCancel={() => onOpenChange(false)}
                onSaved={(message) => {
                  onOpenChange(false)
                  onSaved(message)
                }}
              />
            )}
          </OrganizationDayGate>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function LoadError({
  what,
  message,
  onRetry,
}: {
  what: string
  message: string
  onRetry: () => void
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 text-sm text-destructive"
    >
      <span>
        Could not load the {what}. {message}
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

function RuleForm({
  today,
  basedOn,
  onSaving,
  onCancel,
  onSaved,
}: {
  /** The organization's day, from the settings (the form never starts without it). */
  today: string
  basedOn: CommissionRuleRow | null
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onSaved: (message: string) => void
}) {
  const [form, setForm] = useState<CommissionRuleForm>(() =>
    basedOn
      ? formFromRule(basedOn, scopeKindOf(basedOn), today)
      : emptyForm(today)
  )
  const [errors, setErrors] = useState<CommissionRuleFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const dayBlocked = useDaySubmitBlocked()
  const create = useCreateCommissionRule()
  const lecturers = useLecturers()
  const subjects = useSubjects()
  const grades = useGradeLevels()
  const courses = useCourses()

  const lecturerOptions = (lecturers.data?.lecturers ?? []).map((l) => ({
    value: l.id,
    label: l.fullName,
  }))
  const lecturerName =
    lecturerOptions.find((o) => o.value === form.lecturerId)?.label ??
    basedOn?.lecturerName ??
    "the lecturer"
  const courseOptions = coursesOfLecturer(courses.data, form.lecturerId)
  const subjectOptions = (subjects.data ?? []).map((s) => ({
    value: s.id,
    label: s.name,
  }))
  const gradeOptions = (grades.data ?? []).map((g) => ({
    value: g.id,
    label: g.name,
  }))
  // A chosen value is shown only once its option has loaded; until then the placeholder reads "Loading…" instead of the raw id.
  const known = (options: { value: string }[], value: string) =>
    options.some((o) => o.value === value) ? value : ""
  const needsCourse = form.scopeKind === "course"
  const needsSubject =
    form.scopeKind === "subject" || form.scopeKind === "subject_grade"
  const needsGrade = form.scopeKind === "subject_grade"
  // A course-scoped rule is checked against the lecturer's courses, so it cannot be sent before they have loaded.
  const coursesLoading = needsCourse && courses.data === undefined

  // A prefilled (or earlier chosen) course the lecturer does not teach cannot stay: once the courses are known it is cleared and the person chooses again.
  useEffect(() => {
    if (
      needsCourse &&
      courses.data !== undefined &&
      form.courseId !== "" &&
      !courseOptions.some((o) => o.value === form.courseId)
    )
      setForm((p) => ({ ...p, courseId: "" }))
  }, [needsCourse, courses.data, courseOptions, form.courseId])

  function set<K extends keyof CommissionRuleForm>(
    key: K,
    value: CommissionRuleForm[K]
  ) {
    setForm((p) => ({ ...p, [key]: value }))
    // A refusal answered the draft as it was: once a field changes, it no longer describes this draft.
    setServerError(null)
    setErrors((p) =>
      p[key as keyof CommissionRuleFormErrors]
        ? { ...p, [key]: undefined }
        : p
    )
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    setServerError(null)
    const found = validateForm(form)
    if (Object.keys(found).length > 0) {
      setErrors(found)
      return
    }
    setErrors({})
    inFlight.current = true
    setSaving(true)
    onSaving(true)
    try {
      const { warnings } = await create.mutateAsync(toCreateInput(form))
      onSaved(
        [`Commission rule added for ${lecturerName}.`, ...warnings].join(" ")
      )
    } catch (error) {
      setServerError(
        error instanceof ApiError || error instanceof Error
          ? error.message
          : "Could not add the rule."
      )
    } finally {
      inFlight.current = false
      setSaving(false)
      onSaving(false)
    }
  }

  return (
    <>
      <form
        id="commission-rule-form"
        className="flex flex-col gap-4"
        onSubmit={submit}
        noValidate
      >
        {lecturers.isError ? (
          <LoadError
            what="lecturers"
            message={lecturers.error.message}
            onRetry={() => void lecturers.refetch()}
          />
        ) : null}
        {needsSubject && subjects.isError ? (
          <LoadError
            what="subjects"
            message={subjects.error.message}
            onRetry={() => void subjects.refetch()}
          />
        ) : null}
        {needsGrade && grades.isError ? (
          <LoadError
            what="grades"
            message={grades.error.message}
            onRetry={() => void grades.refetch()}
          />
        ) : null}
        {needsCourse && courses.isError ? (
          <LoadError
            what="courses"
            message={courses.error.message}
            onRetry={() => void courses.refetch()}
          />
        ) : null}

        <Field
          id="cr-lecturer"
          label="Lecturer"
          required
          error={errors.lecturerId}
        >
          <SelectField
            id="cr-lecturer"
            value={known(lecturerOptions, form.lecturerId)}
            options={lecturerOptions}
            placeholder={
              lecturers.isPending ? "Loading lecturers…" : "Select a lecturer"
            }
            disabled={saving || lecturers.isPending}
            invalid={Boolean(errors.lecturerId)}
            required
            onChange={(value) => {
              set("lecturerId", value)
              // A course the new lecturer does not teach cannot stay chosen.
              setForm((p) =>
                p.courseId &&
                !coursesOfLecturer(courses.data, value).some(
                  (c) => c.value === p.courseId
                )
                  ? { ...p, courseId: "" }
                  : p
              )
            }}
          />
        </Field>

        <Field
          id="cr-scope"
          label="Applies to"
          required
          hint={scopeHints[form.scopeKind]}
        >
          <SelectField
            id="cr-scope"
            value={form.scopeKind}
            options={scopeOptions}
            disabled={saving}
            onChange={(value: CommissionScopeKind) => set("scopeKind", value)}
          />
        </Field>

        {needsCourse ? (
          <Field
            id="cr-course"
            label="Course"
            required
            error={errors.courseId}
            hint={
              form.lecturerId && courseOptions.length === 0 && !courses.isPending
                ? "This lecturer teaches no course that can take a rule."
                : "The courses the lecturer teaches."
            }
          >
            <SelectField
              id="cr-course"
              value={known(courseOptions, form.courseId)}
              options={courseOptions}
              placeholder={
                !form.lecturerId
                  ? "Choose the lecturer first"
                  : courses.isPending
                    ? "Loading courses…"
                    : courseOptions.length === 0
                      ? "No course available"
                      : "Select a course"
              }
              disabled={saving || !form.lecturerId || courseOptions.length === 0}
              invalid={Boolean(errors.courseId)}
              required
              onChange={(value) => set("courseId", value)}
            />
          </Field>
        ) : null}

        {needsSubject ? (
          <div
            className={
              needsGrade
                ? "grid grid-cols-1 gap-4 sm:grid-cols-2"
                : "flex flex-col gap-4"
            }
          >
            <Field
              id="cr-subject"
              label="Subject"
              required
              error={errors.subjectId}
            >
              <SelectField
                id="cr-subject"
                value={known(subjectOptions, form.subjectId)}
                options={subjectOptions}
                placeholder={
                  subjects.isPending ? "Loading subjects…" : "Select a subject"
                }
                disabled={saving || subjects.isPending}
                invalid={Boolean(errors.subjectId)}
                required
                onChange={(value) => set("subjectId", value)}
              />
            </Field>
            {needsGrade ? (
              <Field
                id="cr-grade"
                label="Grade"
                required
                error={errors.gradeLevelId}
              >
                <SelectField
                  id="cr-grade"
                  value={known(gradeOptions, form.gradeLevelId)}
                  options={gradeOptions}
                  placeholder={
                    grades.isPending ? "Loading grades…" : "Select a grade"
                  }
                  disabled={saving || grades.isPending}
                  invalid={Boolean(errors.gradeLevelId)}
                  required
                  onChange={(value) => set("gradeLevelId", value)}
                />
              </Field>
            ) : null}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="cr-calc"
            label="Calculation"
            required
            hint={calcTypeHints[form.calcType]}
          >
            <SelectField
              id="cr-calc"
              value={form.calcType}
              options={calcTypeOptions}
              disabled={saving}
              onChange={(value) => set("calcType", value)}
            />
          </Field>
          <Field
            id="cr-rate"
            label={form.calcType === "percent" ? "Percentage" : "Amount (LKR)"}
            required
            error={errors.rate}
            hint={
              form.calcType === "percent"
                ? "From 0 to 100. What the institute keeps."
                : "Per enrolled student per month. 0 or more."
            }
          >
            <Input
              id="cr-rate"
              inputMode="decimal"
              value={form.rate}
              onChange={(event) => set("rate", event.target.value)}
              disabled={saving}
              aria-invalid={errors.rate ? true : undefined}
              aria-describedby={errors.rate ? "cr-rate-error" : undefined}
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="cr-from"
            label="Effective from"
            required
            error={errors.effectiveFrom}
          >
            <Input
              id="cr-from"
              type="date"
              value={form.effectiveFrom}
              onChange={(event) => set("effectiveFrom", event.target.value)}
              disabled={saving}
              aria-invalid={errors.effectiveFrom ? true : undefined}
              aria-describedby={
                errors.effectiveFrom ? "cr-from-error" : undefined
              }
            />
          </Field>
          <Field
            id="cr-to"
            label="Effective to"
            optional
            error={errors.effectiveTo}
            hint="The first day it no longer applies. Leave empty for open-ended."
          >
            <Input
              id="cr-to"
              type="date"
              value={form.effectiveTo}
              onChange={(event) => set("effectiveTo", event.target.value)}
              disabled={saving}
              aria-invalid={errors.effectiveTo ? true : undefined}
              aria-describedby={errors.effectiveTo ? "cr-to-error" : undefined}
            />
          </Field>
        </div>

        <ServerError message={serverError} />
      </form>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="commission-rule-form"
          disabled={saving || dayBlocked || coursesLoading}
        >
          {saving ? "Saving…" : "Add rule"}
        </Button>
      </DialogFooter>
    </>
  )
}
