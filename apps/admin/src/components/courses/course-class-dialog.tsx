"use client"

import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Checkbox } from "@workspace/ui/components/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Switch } from "@workspace/ui/components/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { InfoIcon } from "lucide-react"

import { useBranches } from "@/hooks/branches/use-branches"
import {
  className,
  emptyClassForm,
  minutesOf,
  parseClassForm,
} from "@/hooks/courses/class-form"
import type {
  ClassFormErrors,
  ClassFormState,
} from "@/hooks/courses/class-form"
import type { ClassSetupInput, FeeFrequency } from "@/hooks/courses/types"
import { useGradeLevels } from "@/hooks/grade-levels/use-grade-levels"
import { useLecturers } from "@/hooks/lecturers/use-lecturers"
import { useSubjects } from "@/hooks/subjects/use-subjects"
import { useTerms } from "@/hooks/terms/use-terms"
import {
  deliveryModeLabels,
  getWeekdayName,
  weekdayOptions,
  type DeliveryMode,
} from "@/lib/courses-data"

const deliveryOptions = (Object.keys(deliveryModeLabels) as DeliveryMode[]).map(
  (value) => ({ value, label: deliveryModeLabels[value] })
)

const statusOptions = [
  { value: "draft", label: "Draft" },
  { value: "active", label: "Active" },
]

const frequencyOptions: { value: FeeFrequency; label: string }[] = [
  { value: "monthly", label: "Monthly" },
  { value: "per_term", label: "Once per term" },
]

/** The teacher select's value for "no teacher yet" (a select cannot hold an empty value). */
const NO_TEACHER = "none"

type CourseClassDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Creates the classes; rejects with an Error whose message is shown in the dialog. On success the caller closes the dialog. */
  onCreate: (input: ClassSetupInput) => Promise<void>
}

export function CourseClassDialog({
  open,
  onOpenChange,
  onCreate,
}: CourseClassDialogProps) {
  const [saving, setSaving] = useState(false)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A save in flight cannot be dismissed (Escape, overlay, Close).
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl"
      >
        <DialogHeader>
          <DialogTitle>Create classes</DialogTitle>
          <DialogDescription>
            One class per grade for a subject and term, each with its own price
            and weekly time, made in one step.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while the dialog is open, so every opening starts from a clean form and fresh lists. */}
        {open ? (
          <ClassSetupLoader
            saving={saving}
            setSaving={setSaving}
            onCancel={() => onOpenChange(false)}
            onCreate={onCreate}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/** Loads the lists the form picks from, then mounts the form with its starting values (so no effect has to fill them in later). */
function ClassSetupLoader(props: {
  saving: boolean
  setSaving: (saving: boolean) => void
  onCancel: () => void
  onCreate: (input: ClassSetupInput) => Promise<void>
}) {
  const branches = useBranches()
  const subjects = useSubjects()
  const lecturers = useLecturers()
  const grades = useGradeLevels()
  const terms = useTerms()
  const queries = [branches, subjects, lecturers, grades, terms]
  // The form is held back only while a list it needs has never loaded. A refresh that failed while the list is on screen keeps the form (and its draft,
  // and any error from a save) mounted, and says so beside it.
  const missing = queries.some((q) => q.data === undefined)
  const loadFailed = queries.some((q) => q.isError && q.data === undefined)
  const refreshFailed = queries.some((q) => q.isError && q.data !== undefined)
  const retry = () => {
    for (const q of queries) if (q.isError) void q.refetch()
  }

  if (missing) {
    return (
      <>
        {loadFailed ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive"
          >
            <span>
              Could not load the branches, subjects, grades, terms and teachers
              for this form.
            </span>
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              Retry
            </Button>
          </div>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            Loading branches, subjects, grades, terms and teachers
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={props.onCancel}>
            Cancel
          </Button>
          <Button type="button" disabled>
            Create classes
          </Button>
        </DialogFooter>
      </>
    )
  }

  const activeBranches = (branches.data ?? []).filter((b) => b.isActive)
  const startBranch =
    activeBranches.find((b) => b.isDefault) ??
    (activeBranches.length === 1 ? activeBranches[0] : undefined)
  const termRows = terms.data ?? []
  const startTerm = termRows.find((t) => t.isCurrent)
  return (
    <>
      {refreshFailed ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive"
        >
          <span>
            Could not refresh the lists for this form. What is shown may be out
            of date; your entries are kept.
          </span>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Retry
          </Button>
        </div>
      ) : null}
      <ClassSetupForm
        {...props}
        branches={activeBranches.map((b) => ({ value: b.id, label: b.name }))}
        subjects={(subjects.data ?? []).map((s) => ({
          value: s.id,
          label: s.name,
        }))}
        terms={termRows.map((t) => ({ value: t.id, label: t.name }))}
        gradeRows={(grades.data ?? []).map((g) => ({ id: g.id, name: g.name }))}
        lecturers={lecturers.data?.lecturers ?? []}
        startBranchId={startBranch?.id ?? ""}
        startTermId={startTerm?.id ?? ""}
      />
    </>
  )
}

type Option = { value: string; label: string }

function ClassSetupForm({
  saving,
  setSaving,
  onCancel,
  onCreate,
  branches,
  subjects,
  terms,
  gradeRows,
  lecturers,
  startBranchId,
  startTermId,
}: {
  saving: boolean
  setSaving: (saving: boolean) => void
  onCancel: () => void
  onCreate: (input: ClassSetupInput) => Promise<void>
  branches: Option[]
  subjects: Option[]
  terms: Option[]
  gradeRows: { id: string; name: string }[]
  lecturers: { id: string; fullName: string; branches: { id: string }[] }[]
  startBranchId: string
  startTermId: string
}) {
  const [form, setForm] = useState<ClassFormState>(() => ({
    ...emptyClassForm(
      gradeRows.map((g) => g.id),
      startBranchId
    ),
    termId: startTermId,
  }))
  // The grade list can arrive or change after the form opened (a refresh): rows for grades it did not have are added, and what was typed stays.
  const gradeKey = gradeRows.map((g) => g.id).join(",")
  useEffect(() => {
    setForm((prev) => {
      const have = new Set(prev.grades.map((g) => g.gradeLevelId))
      const added = gradeRows.filter((g) => !have.has(g.id))
      if (added.length === 0) return prev
      return {
        ...prev,
        grades: [
          ...prev.grades,
          ...emptyClassForm(added.map((g) => g.id)).grades,
        ],
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gradeKey])
  const [errors, setErrors] = useState<ClassFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  // Names are not unique, so a double submit would make two sets of classes: the state flips too late to stop a fast second click, this does not.
  const inFlight = useRef(false)

  function set<K extends keyof ClassFormState>(
    key: K,
    value: ClassFormState[K]
  ) {
    setServerError(null)
    setForm((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => (key in prev ? { ...prev, [key]: undefined } : prev))
  }

  function setGrade(
    gradeLevelId: string,
    change: Partial<ClassFormState["grades"][number]>
  ) {
    setServerError(null)
    setForm((prev) => ({
      ...prev,
      grades: prev.grades.map((g) =>
        g.gradeLevelId === gradeLevelId ? { ...g, ...change } : g
      ),
    }))
    setErrors((prev) => ({
      ...prev,
      grades: undefined,
      rows: prev.rows ? { ...prev.rows, [gradeLevelId]: {} } : prev.rows,
    }))
  }

  // Only teachers who teach at the chosen branch are offered (the server holds the same rule); a teacher of another branch is dropped on a branch change.
  const teachersHere = lecturers.filter((l) =>
    l.branches.some((b) => b.id === form.branchId)
  )
  function chooseBranch(branchId: string) {
    setServerError(null)
    setForm((prev) => ({
      ...prev,
      branchId,
      lecturerId: lecturers.some(
        (l) =>
          l.id === prev.lecturerId && l.branches.some((b) => b.id === branchId)
      )
        ? prev.lecturerId
        : "",
    }))
    setErrors((prev) => ({ ...prev, branchId: undefined }))
  }

  const teacherOptions = [
    { value: NO_TEACHER, label: "No teacher yet" },
    ...teachersHere.map((l) => ({ value: l.id, label: l.fullName })),
  ]
  const subjectName =
    subjects.find((s) => s.value === form.subjectId)?.label ?? "Subject"
  const dayNameOf = (weekday: string) =>
    weekday ? getWeekdayName(Number(weekday)) : "Day"
  const chosenCount = form.grades.filter((g) => g.selected).length

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const parsed = parseClassForm(form)
    if (!parsed.ok) {
      setErrors(parsed.errors)
      return
    }
    setErrors({})
    setServerError(null)
    inFlight.current = true
    setSaving(true)
    try {
      await onCreate(parsed.input)
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : "Could not create the classes."
      )
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  const err = (key: keyof ClassFormErrors) =>
    typeof errors[key] === "string" ? (
      <p className="text-xs text-destructive">{errors[key] as string}</p>
    ) : null

  function pick(
    id: string,
    label: string,
    options: Option[],
    value: string | null,
    onChange: (value: string) => void,
    placeholder: string,
    invalid?: boolean
  ) {
    return (
      <Select
        items={options}
        value={value}
        disabled={saving}
        onValueChange={(next) => onChange(next ?? "")}
      >
        <SelectTrigger
          id={id}
          aria-label={label}
          className="w-full"
          aria-invalid={invalid ? true : undefined}
        >
          <SelectValue placeholder={placeholder} />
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

  return (
    <>
      <form
        id="course-class-form"
        className="flex flex-col gap-5"
        onSubmit={handleSubmit}
        noValidate
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="class-branch">Branch</Label>
            {pick(
              "class-branch",
              "Branch",
              branches,
              form.branchId || null,
              chooseBranch,
              "Choose a branch",
              Boolean(errors.branchId)
            )}
            {err("branchId")}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="class-subject">Subject</Label>
            {pick(
              "class-subject",
              "Subject",
              subjects,
              form.subjectId || null,
              (v) => set("subjectId", v),
              "Choose a subject",
              Boolean(errors.subjectId)
            )}
            {err("subjectId")}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="class-term">Term</Label>
            {pick(
              "class-term",
              "Term",
              terms,
              form.termId || null,
              (v) => set("termId", v),
              "Choose a term",
              Boolean(errors.termId)
            )}
            {err("termId")}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="class-group">Group name (optional)</Label>
            <Input
              id="class-group"
              value={form.groupName}
              disabled={saving}
              onChange={(event) => set("groupName", event.target.value)}
              aria-invalid={errors.groupName ? true : undefined}
              placeholder={`${subjectName} — term`}
            />
            {err("groupName")}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="class-batch">Batch label (optional)</Label>
            <Input
              id="class-batch"
              value={form.batchLabel}
              disabled={saving}
              onChange={(event) => set("batchLabel", event.target.value)}
              aria-invalid={errors.batchLabel ? true : undefined}
              placeholder="e.g. Evening batch"
            />
            {err("batchLabel")}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="class-delivery">Delivery mode</Label>
            {pick(
              "class-delivery",
              "Delivery mode",
              deliveryOptions,
              form.deliveryMode,
              (v) => set("deliveryMode", (v || "physical") as DeliveryMode),
              ""
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="class-status">Status</Label>
            {pick(
              "class-status",
              "Status",
              statusOptions,
              form.status,
              (v) => set("status", v === "active" ? "active" : "draft"),
              ""
            )}
            <p className="text-xs text-muted-foreground">
              A draft takes no enrolments until you make it active.
            </p>
          </div>
        </div>

        <fieldset className="flex flex-col gap-3 rounded-lg border p-4">
          <legend className="px-1 text-sm font-medium">Grades and fees</legend>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="class-frequency">Fee is charged</Label>
              {pick(
                "class-frequency",
                "Fee frequency",
                frequencyOptions,
                form.frequency,
                (v) =>
                  set("frequency", v === "per_term" ? "per_term" : "monthly"),
                ""
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="class-fee-name">Fee name (optional)</Label>
              <Input
                id="class-fee-name"
                value={form.feeName}
                disabled={saving}
                onChange={(event) => set("feeName", event.target.value)}
                aria-invalid={errors.feeName ? true : undefined}
                placeholder={`${subjectName} ${form.frequency === "monthly" ? "monthly" : "term"} fee`}
              />
              {err("feeName")}
            </div>
          </div>

          {gradeRows.length === 0 ? (
            <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
              There are no grades yet. Add grades first.
            </p>
          ) : (
            <ul className="flex flex-col divide-y rounded-md border">
              {gradeRows.map((grade) => {
                const row = form.grades.find((g) => g.gradeLevelId === grade.id)
                if (!row) return null
                const rowErrors = errors.rows?.[grade.id]
                return (
                  <li
                    key={grade.id}
                    className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-start sm:gap-x-4"
                  >
                    <Label className="flex min-w-0 flex-1 items-center gap-2 py-2 font-normal">
                      <Checkbox
                        checked={row.selected}
                        disabled={saving}
                        onCheckedChange={(checked) =>
                          setGrade(grade.id, { selected: checked === true })
                        }
                      />
                      <span className="flex min-w-0 flex-col">
                        <span className="text-sm font-medium">
                          {grade.name}
                        </span>
                        {row.selected ? (
                          <span className="truncate text-xs text-muted-foreground">
                            {className(
                              grade.name,
                              subjectName,
                              dayNameOf(
                                form.sameForAll ? form.weekday : row.weekday
                              )
                            )}
                          </span>
                        ) : null}
                      </span>
                    </Label>
                    {row.selected ? (
                      <div className="flex gap-3 sm:w-80">
                        <div className="flex flex-1 flex-col gap-1">
                          <Input
                            aria-label={`${grade.name} fee (LKR)`}
                            inputMode="decimal"
                            value={row.amount}
                            disabled={saving}
                            onChange={(event) =>
                              setGrade(grade.id, { amount: event.target.value })
                            }
                            aria-invalid={rowErrors?.amount ? true : undefined}
                            placeholder="Fee (LKR)"
                          />
                          {rowErrors?.amount ? (
                            <p className="text-xs text-destructive">
                              {rowErrors.amount}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex w-28 flex-col gap-1">
                          <Input
                            aria-label={`${grade.name} capacity`}
                            inputMode="numeric"
                            value={row.capacity}
                            disabled={saving}
                            onChange={(event) =>
                              setGrade(grade.id, {
                                capacity: event.target.value,
                              })
                            }
                            aria-invalid={
                              rowErrors?.capacity ? true : undefined
                            }
                            placeholder="No limit"
                          />
                          {rowErrors?.capacity ? (
                            <p className="text-xs text-destructive">
                              {rowErrors.capacity}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                    {row.selected && !form.sameForAll ? (
                      <div className="grid w-full grid-cols-2 gap-3 sm:basis-full sm:grid-cols-4">
                        <div className="flex flex-col gap-1">
                          {pick(
                            `class-weekday-${grade.id}`,
                            `${grade.name} day of the week`,
                            weekdayOptions,
                            row.weekday || null,
                            (v) => setGrade(grade.id, { weekday: v }),
                            "Day",
                            Boolean(rowErrors?.weekday)
                          )}
                          {rowErrors?.weekday ? (
                            <p className="text-xs text-destructive">
                              {rowErrors.weekday}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex flex-col gap-1">
                          <Input
                            aria-label={`${grade.name} start time`}
                            type="time"
                            value={row.startsAt}
                            disabled={saving}
                            onChange={(event) =>
                              setGrade(grade.id, {
                                startsAt: event.target.value,
                              })
                            }
                            aria-invalid={
                              rowErrors?.startsAt ? true : undefined
                            }
                          />
                          {rowErrors?.startsAt ? (
                            <p className="text-xs text-destructive">
                              {rowErrors.startsAt}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex flex-col gap-1">
                          <Input
                            aria-label={`${grade.name} end time`}
                            type="time"
                            value={row.endsAt}
                            disabled={saving}
                            onChange={(event) =>
                              setGrade(grade.id, { endsAt: event.target.value })
                            }
                            aria-invalid={rowErrors?.endsAt ? true : undefined}
                          />
                          {rowErrors?.endsAt ? (
                            <p className="text-xs text-destructive">
                              {rowErrors.endsAt}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex flex-col gap-1">
                          <Input
                            aria-label={`${grade.name} room`}
                            value={row.room}
                            disabled={saving}
                            onChange={(event) =>
                              setGrade(grade.id, { room: event.target.value })
                            }
                            aria-invalid={rowErrors?.room ? true : undefined}
                            placeholder="Room (optional)"
                          />
                          {rowErrors?.room ? (
                            <p className="text-xs text-destructive">
                              {rowErrors.room}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
          {err("grades")}
          <p className="text-xs text-muted-foreground">
            {chosenCount > 0
              ? `${chosenCount} ${chosenCount === 1 ? "class" : "classes"} will be made. `
              : ""}
            Each grade has its own fee, charged{" "}
            {form.frequency === "monthly" ? "every month" : "once per term"}.
            Capacity is optional.
          </p>
        </fieldset>

        <fieldset className="flex flex-col gap-4 rounded-lg border p-4">
          <legend className="px-1 text-sm font-medium">Weekly schedule</legend>
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor="class-same-time" className="text-sm">
                Same day and time for all grades
              </Label>
              <p className="text-xs text-muted-foreground">
                {form.sameForAll
                  ? "Every class gets the schedule below."
                  : "Set each grade's own day, time and room in its row above."}
              </p>
            </div>
            <Switch
              id="class-same-time"
              checked={form.sameForAll}
              disabled={saving}
              onCheckedChange={(checked) => {
                const on = Boolean(checked)
                setServerError(null)
                setForm((prev) => {
                  if (
                    !on ||
                    prev.weekday ||
                    prev.startsAt ||
                    prev.endsAt ||
                    prev.room
                  ) {
                    return { ...prev, sameForAll: on }
                  }
                  // Start from the first chosen grade's own schedule, so nothing typed is lost.
                  const first = prev.grades.find(
                    (g) =>
                      g.selected &&
                      (g.weekday || g.startsAt || g.endsAt || g.room)
                  )
                  return {
                    ...prev,
                    sameForAll: on,
                    ...(first
                      ? {
                          weekday: first.weekday,
                          startsAt: first.startsAt,
                          endsAt: first.endsAt,
                          room: first.room,
                        }
                      : {}),
                  }
                })
                setErrors((prev) => ({
                  ...prev,
                  weekday: undefined,
                  startsAt: undefined,
                  endsAt: undefined,
                  room: undefined,
                  rows: undefined,
                }))
              }}
            />
          </div>
          {form.sameForAll ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="class-weekday">Day</Label>
                {pick(
                  "class-weekday",
                  "Day of the week",
                  weekdayOptions,
                  form.weekday || null,
                  (v) => set("weekday", v),
                  "Choose a day",
                  Boolean(errors.weekday)
                )}
                {err("weekday")}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="class-starts">Starts</Label>
                <Input
                  id="class-starts"
                  type="time"
                  value={form.startsAt}
                  disabled={saving}
                  onChange={(event) => {
                    const next = event.target.value
                    set("startsAt", next)
                    // The end time is judged against the start: the error goes only when an end time is there and no longer precedes the new start.
                    const from = minutesOf(next)
                    const to = minutesOf(form.endsAt)
                    if (
                      errors.endsAt &&
                      from !== undefined &&
                      to !== undefined &&
                      to > from
                    )
                      setErrors((prev) => ({ ...prev, endsAt: undefined }))
                  }}
                  aria-invalid={errors.startsAt ? true : undefined}
                />
                {err("startsAt")}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="class-ends">Ends</Label>
                <Input
                  id="class-ends"
                  type="time"
                  value={form.endsAt}
                  disabled={saving}
                  onChange={(event) => set("endsAt", event.target.value)}
                  aria-invalid={errors.endsAt ? true : undefined}
                />
                {err("endsAt")}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="class-room">Room (optional)</Label>
                <Input
                  id="class-room"
                  value={form.room}
                  disabled={saving}
                  onChange={(event) => set("room", event.target.value)}
                  aria-invalid={errors.room ? true : undefined}
                  placeholder="e.g. Hall A"
                />
                {err("room")}
              </div>
            </div>
          ) : null}
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="class-teacher">Teacher (optional)</Label>
          {pick(
            "class-teacher",
            "Teacher",
            teacherOptions,
            form.lecturerId || NO_TEACHER,
            (v) => set("lecturerId", !v || v === NO_TEACHER ? "" : v),
            ""
          )}
          <p className="text-xs text-muted-foreground">
            {form.branchId && teachersHere.length === 0
              ? "No teacher teaches at this branch yet. Add the branch to a teacher under Lecturers first, or add a teacher later."
              : "Only teachers at the chosen branch are listed. The teacher gets the full share of every class."}
          </p>
        </div>

        {serverError ? (
          <p role="alert" className="text-sm text-destructive">
            {serverError}
          </p>
        ) : null}

        <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Each class&apos;s fee is its default fee and takes effect today (or
            on the term&apos;s first day, if the term has already begun). A
            student of another grade who is enrolled by an override pays the
            class&apos;s fee. A room or teacher already booked at that time
            refuses the setup; the grades made here may share them. More
            schedule slots and teachers are added later. The branch, subject and
            term cannot change once the classes are created.
          </span>
        </div>
      </form>

      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" form="course-class-form" disabled={saving}>
          {saving
            ? "Creating"
            : chosenCount > 1
              ? `Create ${chosenCount} classes`
              : "Create class"}
        </Button>
      </DialogFooter>
    </>
  )
}
