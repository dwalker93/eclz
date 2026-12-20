"use client"

import { useState } from "react"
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
import { CalendarPlusIcon } from "lucide-react"

import {
  Field,
  SelectField,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { OrganizationDayGate } from "@/components/organization/organization-day-gate"
import {
  TOPIC_MAX,
  createBody,
  createProblems,
  normalizeMeeting,
  creatableCourses,
  effectiveMode,
  emptyCreateForm,
} from "@/hooks/attendance/attendance-form"
import type { CreateForm } from "@/hooks/attendance/attendance-form"
import { deliveryLabels } from "@/hooks/attendance/attendance-view"
import type { DeliveryMode, SessionOptions } from "@/hooks/attendance/types"
import { useCreateSession } from "@/hooks/attendance/use-attendance-mutations"
import { ApiError } from "@/lib/api-client"

type Done = (message: string) => void

/** Create a session for a course the caller may mark in. The day starts on the organization's day. */
export function CreateSessionDialog({
  open,
  onOpenChange,
  options,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  options: SessionOptions | undefined
  onDone: Done
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarPlusIcon className="size-4" aria-hidden="true" />
            Create session
          </DialogTitle>
          <DialogDescription>
            Add a class session so attendance can be marked for it.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <OrganizationDayGate>
            {(today) => (
              <SessionForm
                today={today}
                options={options}
                onSaving={setSaving}
                onCancel={() => onOpenChange(false)}
                onDone={(message) => {
                  onOpenChange(false)
                  onDone(message)
                }}
              />
            )}
          </OrganizationDayGate>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function SessionForm({
  today,
  options,
  onSaving,
  onCancel,
  onDone,
}: {
  today: string
  options: SessionOptions | undefined
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onDone: Done
}) {
  const create = useCreateSession()
  const [form, setForm] = useState<CreateForm>(() => emptyCreateForm(today))
  const [showErrors, setShowErrors] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)

  const courses = creatableCourses(options?.courses)
  const course = courses.find((c) => c.id === form.courseId)
  const mode = effectiveMode(form, course)
  const problems = createProblems(form, course)
  const shown = showErrors ? problems : {}
  const saving = create.isPending

  const set = <K extends keyof CreateForm>(key: K, value: CreateForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    setServerError(null)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    if (!course || Object.keys(problems).length > 0) {
      setShowErrors(true)
      return
    }
    setServerError(null)
    onSaving(true)
    create.mutate(createBody(form, course), {
      onSuccess: () => onDone("Session created."),
      onError: (e) =>
        setServerError(
          e instanceof ApiError ? e.message : "Could not create the session."
        ),
      onSettled: () => onSaving(false),
    })
  }

  const courseOptions = courses.map((c) => ({
    value: c.id,
    label: `${c.name} · ${c.branchName}`,
  }))
  const intakeOptions = [
    { value: "", label: "Whole course" },
    ...(course?.intakes ?? []).map((i) => ({ value: i.id, label: i.name })),
  ]
  const modeOptions: { value: DeliveryMode | ""; label: string }[] = [
    { value: "", label: course ? `Course default (${deliveryLabels[course.deliveryMode]})` : "Course default" },
    { value: "physical", label: deliveryLabels.physical },
    { value: "online", label: deliveryLabels.online },
    { value: "hybrid", label: deliveryLabels.hybrid },
  ]
  const providerOptions = [
    { value: "" as const, label: "No meeting link" },
    { value: "zoom" as const, label: "Zoom" },
    { value: "teams" as const, label: "Teams" },
    { value: "other" as const, label: "Other" },
  ]

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {courses.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {options
            ? "There is no course you can create sessions for. Attendance has to be switched on for the course, and the course must be a draft or active."
            : "Loading courses…"}
        </p>
      ) : null}

      <Field id="ses-course" label="Course" required error={shown.courseId}>
        <SelectField
          id="ses-course"
          value={form.courseId}
          options={courseOptions}
          placeholder="Choose a course"
          invalid={Boolean(shown.courseId)}
          required
          onChange={(v) => {
            setForm((f) => ({ ...f, courseId: v, intakeId: "", deliveryMode: "", meetingProvider: "", meetingUrl: "" }))
            setServerError(null)
          }}
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field id="ses-date" label="Day" required error={shown.sessionDate}>
          <Input
            id="ses-date"
            type="date"
            value={form.sessionDate}
            onChange={(e) => set("sessionDate", e.target.value)}
            aria-invalid={shown.sessionDate ? true : undefined}
          />
        </Field>
        <Field id="ses-start" label="Starts" required error={shown.startsAt}>
          <Input
            id="ses-start"
            type="time"
            value={form.startsAt}
            onChange={(e) => set("startsAt", e.target.value)}
            aria-invalid={shown.startsAt ? true : undefined}
          />
        </Field>
        <Field id="ses-end" label="Ends" required error={shown.endsAt}>
          <Input
            id="ses-end"
            type="time"
            value={form.endsAt}
            onChange={(e) => set("endsAt", e.target.value)}
            aria-invalid={shown.endsAt ? true : undefined}
          />
        </Field>
      </div>

      {course && course.intakes.length > 0 ? (
        <Field id="ses-intake" label="Intake" optional hint="Only the students of this intake are on the register.">
          <SelectField
            id="ses-intake"
            value={form.intakeId}
            options={intakeOptions}
            onChange={(v) => set("intakeId", v)}
          />
        </Field>
      ) : null}

      <Field id="ses-topic" label="Topic" optional error={shown.topic}>
        <Input
          id="ses-topic"
          value={form.topic}
          maxLength={TOPIC_MAX + 50}
          onChange={(e) => set("topic", e.target.value)}
          aria-invalid={shown.topic ? true : undefined}
        />
      </Field>

      <Field id="ses-mode" label="Delivery" optional>
        <SelectField
          id="ses-mode"
          value={form.deliveryMode}
          options={modeOptions}
          disabled={!course}
          onChange={(v) => setForm((f) => normalizeMeeting({ ...f, deliveryMode: v }, course))}
        />
      </Field>

      {mode !== "physical" ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="ses-provider" label="Meeting" optional error={shown.meetingProvider}>
            <SelectField
              id="ses-provider"
              value={form.meetingProvider}
              options={providerOptions}
              invalid={Boolean(shown.meetingProvider)}
              onChange={(v) => set("meetingProvider", v)}
            />
          </Field>
          <Field id="ses-url" label="Meeting link" optional error={shown.meetingUrl}>
            <Input
              id="ses-url"
              type="url"
              inputMode="url"
              value={form.meetingUrl}
              onChange={(e) => set("meetingUrl", e.target.value)}
              placeholder="https://"
              aria-invalid={shown.meetingUrl ? true : undefined}
            />
          </Field>
        </div>
      ) : shown.meetingProvider ? (
        <p role="alert" className="text-sm text-destructive">
          {shown.meetingProvider}
        </p>
      ) : null}

      <ServerError message={serverError} />

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || courses.length === 0}>
          {saving ? "Creating…" : "Create session"}
        </Button>
      </DialogFooter>
    </form>
  )
}
