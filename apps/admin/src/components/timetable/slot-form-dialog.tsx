"use client"

import { useRef, useState } from "react"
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
import type { CourseRow } from "@/hooks/courses/types"
import type { IntakeRow } from "@/hooks/intakes/types"
import {
  parseSlotEdit,
  parseSlotForm,
  slotFormFrom,
  type SlotFormErrors,
  type SlotFormState,
} from "@/hooks/timetable/slot-form"
import { WEEKDAYS, weekdayName } from "@/hooks/timetable/slot-view"
import type { SlotRow } from "@/hooks/timetable/types"
import {
  useCreateSlot,
  useUpdateSlot,
} from "@/hooks/timetable/use-slot-mutations"

type SlotFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The slot being edited, or null for a new one. */
  slot: SlotRow | null
  /** Scheduled draft or active courses a slot can be added to. */
  courses: CourseRow[]
  intakes: IntakeRow[]
  onSaved: (message: string) => void
}

export function SlotFormDialog(props: SlotFormDialogProps) {
  const [saving, setSaving] = useState(false)
  const isEdit = props.slot !== null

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
          <DialogTitle>
            {isEdit ? "Edit weekly slot" : "Add a weekly slot"}
          </DialogTitle>
          <DialogDescription>
            The slot repeats every week. A room or a teacher already in use at
            that time is refused. Dated sessions already made are not changed.
          </DialogDescription>
        </DialogHeader>
        {props.open ? <SlotForm {...props} onSaving={setSaving} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function SlotForm({
  slot,
  courses,
  intakes,
  onOpenChange,
  onSaved,
  onSaving,
}: SlotFormDialogProps & { onSaving: (saving: boolean) => void }) {
  const isEdit = slot !== null
  const [form, setForm] = useState<SlotFormState>(() => slotFormFrom(slot))
  // The slot as it was when the form opened. A refresh may bring newer times or room; an edit compares against what the person saw, so a field they
  // did not touch is never sent and cannot overwrite someone else's change.
  const [opened] = useState(slot)
  const [errors, setErrors] = useState<SlotFormErrors>({})
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const inFlight = useRef(false)
  const create = useCreateSlot()
  const update = useUpdateSlot()

  const course = isEdit
    ? slot.course
    : courses.find((c) => c.id === form.courseId)
  const isProgram = course?.kind === "program"
  const courseIntakes = intakes.filter((i) => i.program.id === form.courseId)
  const courseOptions = [
    { value: "", label: "Choose a class or program" },
    ...courses.map((c) => ({
      value: c.id,
      label: `${c.name} · ${c.branch.name}`,
    })),
  ]
  const intakeOptions = [
    { value: "", label: "All intakes" },
    ...courseIntakes.map((i) => ({ value: i.id, label: i.name })),
  ]

  function set<K extends keyof SlotFormState>(key: K, value: SlotFormState[K]) {
    setForm((previous) => ({
      ...previous,
      [key]: value,
      ...(key === "courseId" ? { intakeId: "" } : {}),
    }))
    setErrors((previous) =>
      previous[key] ? { ...previous, [key]: undefined } : previous
    )
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const editParsed = isEdit ? parseSlotEdit(form, opened!) : null
    const createParsed = isEdit ? null : parseSlotForm(form, true)
    const failed =
      editParsed && !editParsed.ok
        ? editParsed
        : createParsed && !createParsed.ok
          ? createParsed
          : null
    if (failed && !failed.ok) {
      setErrors(failed.errors)
      return
    }
    setErrors({})
    if (editParsed?.ok && Object.keys(editParsed.input).length === 0) {
      onOpenChange(false)
      return
    }
    setServerError(null)
    inFlight.current = true
    setSaving(true)
    onSaving(true)
    try {
      if (editParsed?.ok) {
        await update.mutateAsync({ slotId: slot!.id, ...editParsed.input })
        onSaved(
          `${slot!.course.name}: the ${weekdayName(slot!.weekday)} slot was updated.`
        )
      } else if (createParsed?.ok) {
        await create.mutateAsync(createParsed.input)
        onSaved(
          `${course?.name ?? "The class"}: a ${weekdayName(createParsed.input.weekday)} slot was added.`
        )
      }
      onOpenChange(false)
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : "Could not save the slot."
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
        id="slot-form"
        className="flex flex-col gap-4"
        onSubmit={submit}
        noValidate
      >
        <Field
          id="slot-course"
          label="Class or program"
          required
          error={errors.courseId}
        >
          {isEdit ? (
            <Input
              id="slot-course"
              value={`${slot.course.name} · ${slot.branch.name}`}
              readOnly
              disabled
            />
          ) : (
            <SelectField
              id="slot-course"
              value={form.courseId}
              options={courseOptions}
              disabled={saving}
              invalid={Boolean(errors.courseId)}
              onChange={(value) => set("courseId", value)}
            />
          )}
        </Field>

        {isProgram ? (
          <Field
            id="slot-intake"
            label="Intake"
            optional
            hint="Leave on all intakes for a slot every intake shares."
          >
            <SelectField
              id="slot-intake"
              value={form.intakeId}
              options={intakeOptions}
              disabled={saving}
              onChange={(value) => set("intakeId", value)}
            />
          </Field>
        ) : null}

        <Field id="slot-weekday" label="Day" required error={errors.weekday}>
          <SelectField
            id="slot-weekday"
            value={form.weekday}
            placeholder="Choose the day"
            options={WEEKDAYS.map((d) => ({
              value: String(d.value),
              label: d.label,
            }))}
            disabled={saving}
            invalid={Boolean(errors.weekday)}
            onChange={(value) => set("weekday", value)}
          />
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="slot-start"
            label="Starts"
            required
            error={errors.startsAt}
          >
            <Input
              id="slot-start"
              type="time"
              value={form.startsAt}
              onChange={(event) => set("startsAt", event.target.value)}
              disabled={saving}
              aria-invalid={errors.startsAt ? true : undefined}
            />
          </Field>
          <Field id="slot-end" label="Ends" required error={errors.endsAt}>
            <Input
              id="slot-end"
              type="time"
              value={form.endsAt}
              onChange={(event) => set("endsAt", event.target.value)}
              disabled={saving}
              aria-invalid={errors.endsAt ? true : undefined}
            />
          </Field>
        </div>

        <Field
          id="slot-room"
          label="Room"
          optional
          error={errors.room}
          hint="Two classes of one branch cannot use the same room at the same time."
        >
          <Input
            id="slot-room"
            value={form.room}
            onChange={(event) => set("room", event.target.value)}
            disabled={saving}
            aria-invalid={errors.room ? true : undefined}
          />
        </Field>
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
        <Button type="submit" form="slot-form" disabled={saving}>
          {saving ? "Saving…" : isEdit ? "Save changes" : "Add slot"}
        </Button>
      </DialogFooter>
    </>
  )
}
