"use client"

import { useMemo, useRef, useState } from "react"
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

import {
  Field,
  SelectField,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { useCourses } from "@/hooks/courses/use-courses"
import {
  emptyEnrollForm,
  parseEnrollForm,
  type EnrollFormErrors,
  type EnrollFormState,
} from "@/hooks/enrollments/enroll-form"
import {
  enrollableCourses,
  feeChoice,
  feeOptionsFor,
  needsIntake,
  openIntakesOf,
  seatsLeft,
} from "@/hooks/enrollments/enrollment-view"
import { useEnroll } from "@/hooks/enrollments/use-enrollment-mutations"
import {
  rateInForce,
  formatAmount,
} from "@/hooks/fee-structures/fee-view"
import { useFeeStructures } from "@/hooks/fee-structures/use-fee-structures"
import { useIntakes } from "@/hooks/intakes/use-intakes"
import { ApiError } from "@/lib/api-client"
import { OrganizationDayGate } from "@/components/organization/organization-day-gate"
import { useDaySubmitBlocked } from "@/hooks/organization/use-organization-day"

type EnrollDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  studentId: string
  studentName: string
  onDone: (message: string) => void
}

export function EnrollDialog(props: EnrollDialogProps) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (!next && saving) return
        props.onOpenChange(next)
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>Enrol {props.studentName}</DialogTitle>
          <DialogDescription>
            The student gets a place in the class or program. A one-time package
            also creates its invoice at today&apos;s rate.
          </DialogDescription>
        </DialogHeader>
        {props.open ? (
          <OrganizationDayGate>
            {(today) => (
              <EnrollForm {...props} today={today} onSaving={setSaving} />
            )}
          </OrganizationDayGate>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function EnrollForm({
  studentId,
  studentName,
  onOpenChange,
  onDone,
  today,
  onSaving,
}: EnrollDialogProps & {
  /** The organization's day, for the rate in force today. */
  today: string
  onSaving: (saving: boolean) => void
}) {
  const [form, setForm] = useState<EnrollFormState>(emptyEnrollForm)
  const [errors, setErrors] = useState<EnrollFormErrors>({})
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [gradeNote, setGradeNote] = useState<string | null>(null)
  const inFlight = useRef(false)
  const enroll = useEnroll()
  const coursesQuery = useCourses()
  const intakesQuery = useIntakes()
  const feesQuery = useFeeStructures()
  const dayBlocked = useDaySubmitBlocked()

  const courses = useMemo(
    () => enrollableCourses(coursesQuery.data ?? []),
    [coursesQuery.data]
  )
  const course = courses.find((c) => c.id === form.courseId) ?? null
  const intakeRequired = course ? needsIntake(course) : false
  const intakes = useMemo(
    () => (course ? openIntakesOf(intakesQuery.data ?? [], course.id) : []),
    [intakesQuery.data, course]
  )
  const intake = intakes.find((i) => i.id === form.intakeId) ?? null
  const structures = useMemo(
    () => (feesQuery.data ?? []).filter((s) => s.course.id === course?.id),
    [feesQuery.data, course]
  )
  const options = course
    ? feeOptionsFor(feesQuery.data ?? [], course.id, intake?.id ?? null)
    : []
  // The fee list decides whether a course is free or needs a choice, so nothing is decided until it has loaded; a failed load is not an empty list.
  const feesReady = feesQuery.isSuccess
  const choice =
    course && feesReady ? feeChoice(structures, intake?.id ?? null) : null
  const chosenFee =
    options.find((s) => s.id === form.feeStructureId) ??
    (choice?.kind === "auto" && !form.feeStructureId ? choice.option : null)
  const isPackage = chosenFee?.billingType === "one_time_package"
  const plans = (chosenFee?.installmentOptions ?? []).filter((p) => p.isActive)
  const rateToday = chosenFee ? rateInForce(chosenFee, today) : null
  const seats = course ? seatsLeft(course, intake) : null

  function set<K extends keyof EnrollFormState>(
    key: K,
    value: EnrollFormState[K]
  ) {
    setForm((previous) => ({
      ...previous,
      [key]: value,
      ...(key === "courseId"
        ? {
            intakeId: "",
            feeStructureId: "",
            installmentOptionId: "",
            preferredMode: "" as const,
            override: false,
            overrideReason: "",
          }
        : {}),
      ...(key === "intakeId"
        ? { feeStructureId: "", installmentOptionId: "" }
        : {}),
      ...(key === "feeStructureId" ? { installmentOptionId: "" } : {}),
    }))
    if (key === "courseId") setGradeNote(null)
    setErrors((previous) =>
      previous[key] ? { ...previous, [key]: undefined } : previous
    )
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    if (course && !feesReady) {
      setServerError(
        "The fee options have not loaded. Reload them below, then try again."
      )
      return
    }
    const parsed = parseEnrollForm(form, {
      studentId,
      needsIntake: intakeRequired,
      feeNeedsChoice: choice?.kind === "choose",
      isPackage,
    })
    if (!parsed.ok) {
      setErrors(parsed.errors)
      return
    }
    setErrors({})
    setServerError(null)
    inFlight.current = true
    setSaving(true)
    onSaving(true)
    try {
      const result = await enroll.mutateAsync(parsed.input)
      onDone(
        `${studentName} is enrolled in ${course?.name ?? "the course"}.${result.invoiceId ? " An invoice was created for the package." : ""}`
      )
      onOpenChange(false)
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === "grade_not_allowed" &&
        !form.override
      ) {
        setGradeNote(error.message)
        setForm((previous) => ({ ...previous, override: true }))
      } else {
        setServerError(
          error instanceof Error
            ? error.message
            : "Could not enrol the student."
        )
      }
    } finally {
      inFlight.current = false
      setSaving(false)
      onSaving(false)
    }
  }

  const courseOptions = [
    { value: "", label: "Choose a class or program" },
    ...courses.map((c) => ({
      value: c.id,
      label: `${c.name} · ${c.branch.name}`,
    })),
  ]
  const feeSelectOptions = [
    {
      value: "",
      label:
        choice?.kind === "auto"
          ? `Automatic: ${choice.option.name}`
          : choice?.kind === "free"
            ? "Free (no fee option)"
            : choice?.kind === "choose"
              ? "Choose a fee option"
              : feesQuery.isError
                ? "Fee options unavailable"
                : "Loading fee options…",
    },
    ...options.map((s) => {
      const rate = rateInForce(s, today)
      return {
        value: s.id,
        label: `${s.name}${
          rate
            ? rate.exact
              ? ` · LKR ${formatAmount(rate.amount)}`
              : ` · from LKR ${formatAmount(rate.amount)} (by grade)`
            : ""
        }`,
      }
    }),
  ]

  return (
    <>
      <form
        id="enroll-form"
        className="flex flex-col gap-4"
        onSubmit={submit}
        noValidate
      >
        <Field
          id="enroll-course"
          label="Class or program"
          required
          error={errors.courseId}
        >
          <SelectField
            id="enroll-course"
            value={form.courseId}
            options={courseOptions}
            disabled={saving || coursesQuery.isLoading}
            required
            invalid={Boolean(errors.courseId)}
            onChange={(value) => set("courseId", value)}
          />
        </Field>
        {coursesQuery.isError ? (
          <p role="alert" className="text-sm text-destructive">
            Could not load the courses. Close this and try again.
          </p>
        ) : null}

        {course && intakeRequired ? (
          <Field
            id="enroll-intake"
            label="Intake"
            required
            error={errors.intakeId}
          >
            <SelectField
              id="enroll-intake"
              value={form.intakeId}
              options={[
                {
                  value: "",
                  label:
                    intakes.length === 0
                      ? "No open intake"
                      : "Choose the intake",
                },
                ...intakes.map((i) => ({ value: i.id, label: i.name })),
              ]}
              disabled={saving}
              required
              invalid={Boolean(errors.intakeId)}
              onChange={(value) => set("intakeId", value)}
            />
          </Field>
        ) : null}

        {course ? (
          <p className="text-sm text-muted-foreground">
            {seats === null
              ? "No seat limit."
              : seats === 0
                ? "No seats left: the enrolment will be refused."
                : `${seats} ${seats === 1 ? "seat" : "seats"} left.`}
          </p>
        ) : null}

        {course ? (
          <Field
            id="enroll-fee"
            label="Fee option"
            error={errors.feeStructureId}
            hint={
              chosenFee && isPackage && !rateToday
                ? "No rate is in force today for this option, so the enrolment would be refused."
                : undefined
            }
          >
            <SelectField
              id="enroll-fee"
              value={form.feeStructureId}
              options={feeSelectOptions}
              disabled={saving || !feesReady}
              invalid={Boolean(errors.feeStructureId)}
              onChange={(value) => set("feeStructureId", value)}
            />
          </Field>
        ) : null}
        {course && feesQuery.isError ? (
          <div
            role="alert"
            className="flex items-center gap-3 text-sm text-destructive"
          >
            <span>Could not load the fee options.</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void feesQuery.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : null}

        {isPackage && plans.length > 0 ? (
          <Field id="enroll-plan" label="Installment plan" optional>
            <SelectField
              id="enroll-plan"
              value={form.installmentOptionId}
              options={[
                { value: "", label: "Pay in full" },
                ...plans.map((p) => ({
                  value: p.id,
                  label: `${p.name} · ${p.installmentCount} installments`,
                })),
              ]}
              disabled={saving}
              onChange={(value) => set("installmentOptionId", value)}
            />
          </Field>
        ) : null}

        {isPackage && !form.installmentOptionId ? (
          <Field
            id="enroll-due"
            label="Invoice due after (days)"
            optional
            error={errors.dueAfterDays}
            hint="Leave blank for 7 days."
          >
            <Input
              id="enroll-due"
              inputMode="numeric"
              value={form.dueAfterDays}
              onChange={(event) => set("dueAfterDays", event.target.value)}
              disabled={saving}
              aria-invalid={errors.dueAfterDays ? true : undefined}
              aria-describedby={
                errors.dueAfterDays ? "enroll-due-error" : undefined
              }
            />
          </Field>
        ) : null}

        {course?.deliveryMode === "hybrid" ? (
          <Field id="enroll-mode" label="Preferred mode" optional>
            <SelectField
              id="enroll-mode"
              value={form.preferredMode}
              options={[
                { value: "", label: "No preference" },
                { value: "physical", label: "Physical" },
                { value: "online", label: "Online" },
              ]}
              disabled={saving}
              onChange={(value) =>
                set("preferredMode", value as EnrollFormState["preferredMode"])
              }
            />
          </Field>
        ) : null}

        {form.override ? (
          <div className="flex flex-col gap-3 rounded-md border border-amber-600/30 bg-amber-500/10 p-3">
            <p className="text-sm">
              {gradeNote ??
                "The student's grade is not one this course serves."}{" "}
              To enrol anyway, give the reason. It is recorded in the audit log.
            </p>
            <Field
              id="enroll-override"
              label="Reason"
              required
              error={errors.overrideReason}
            >
              <Input
                id="enroll-override"
                value={form.overrideReason}
                onChange={(event) => set("overrideReason", event.target.value)}
                disabled={saving}
                required
                aria-required="true"
                aria-invalid={errors.overrideReason ? true : undefined}
                aria-describedby={
                  errors.overrideReason ? "enroll-override-error" : undefined
                }
              />
            </Field>
          </div>
        ) : null}

        <ServerError message={serverError} />
      </form>
      <DialogFooter className="gap-2">
        <Button
          variant="outline"
          onClick={() => onOpenChange(false)}
          disabled={saving}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          form="enroll-form"
          disabled={saving || dayBlocked || Boolean(course && !feesReady)}
        >
          {saving ? "Enrolling…" : form.override ? "Enrol anyway" : "Enrol"}
        </Button>
      </DialogFooter>
    </>
  )
}
