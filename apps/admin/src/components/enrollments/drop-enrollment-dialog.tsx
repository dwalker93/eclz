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
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { parseDropReason } from "@/hooks/enrollments/enroll-form"
import { dayBefore } from "@/hooks/enrollments/enrollment-view"
import type { EnrollmentRow } from "@/hooks/enrollments/types"
import { useDropEnrollment } from "@/hooks/enrollments/use-enrollment-mutations"

type DropDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  enrollment: EnrollmentRow | null
  onDone: (message: string) => void
}

export function DropEnrollmentDialog(props: DropDialogProps) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (!next && saving) return
        props.onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Drop this enrolment</DialogTitle>
          <DialogDescription>
            Access ends today. Invoices already issued stay as they are and
            unpaid ones are not cancelled. To enrol again, make a new enrolment.
          </DialogDescription>
        </DialogHeader>
        {props.open && props.enrollment ? (
          <DropForm
            {...props}
            enrollment={props.enrollment}
            onSaving={setSaving}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function DropForm({
  enrollment,
  onOpenChange,
  onDone,
  onSaving,
}: Omit<DropDialogProps, "enrollment"> & {
  enrollment: EnrollmentRow
  onSaving: (saving: boolean) => void
}) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | undefined>()
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const drop = useDropEnrollment()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const parsed = parseDropReason(reason)
    if (!parsed.ok) {
      setError(parsed.errors.reason)
      return
    }
    setError(undefined)
    setServerError(null)
    inFlight.current = true
    setSaving(true)
    onSaving(true)
    try {
      await drop.mutateAsync({
        enrollmentId: enrollment.id,
        reason: parsed.reason,
      })
      onDone(
        `${enrollment.student.fullName} was dropped from ${enrollment.course.name}.`
      )
      onOpenChange(false)
    } catch (e) {
      setServerError(
        e instanceof Error ? e.message : "Could not drop the enrolment."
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
        id="drop-form"
        className="flex flex-col gap-4"
        onSubmit={submit}
        noValidate
      >
        <p className="text-sm">
          {enrollment.student.fullName} · {enrollment.course.name}
          {enrollment.intake ? ` · ${enrollment.intake.name}` : ""}
        </p>
        {enrollment.accessEndsOn ? (
          <p className="text-sm text-muted-foreground">
            Paid access already runs only until{" "}
            {dayBefore(enrollment.accessEndsOn)}; it will not be extended.
          </p>
        ) : null}
        <Field id="drop-reason" label="Reason" required error={error}>
          <Input
            id="drop-reason"
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
              setError(undefined)
            }}
            disabled={saving}
            required
            aria-required="true"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "drop-reason-error" : undefined}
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
          Keep enrolment
        </Button>
        <Button
          type="submit"
          form="drop-form"
          variant="destructive"
          disabled={saving}
        >
          {saving ? "Dropping…" : "Drop enrolment"}
        </Button>
      </DialogFooter>
    </>
  )
}
