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
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { InfoIcon } from "lucide-react"

import { nextCourseStatuses } from "@/hooks/courses/types"
import type { CourseEdit, CourseRow } from "@/hooks/courses/types"
import {
  courseStatusLabels,
  deliveryModeLabels,
  type CourseStatus,
  type DeliveryMode,
} from "@/lib/courses-data"

const deliveryOptions = (Object.keys(deliveryModeLabels) as DeliveryMode[]).map(
  (value) => ({ value, label: deliveryModeLabels[value] })
)

type CourseEditDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  course: CourseRow | null
  /** Saves; rejects with an Error whose message is shown in the dialog. */
  onSave: (input: CourseEdit, courseId: string) => Promise<void>
}

export function CourseEditDialog({
  open,
  onOpenChange,
  course,
  onSave,
}: CourseEditDialogProps) {
  const [name, setName] = useState("")
  const [capacity, setCapacity] = useState("")
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>("physical")
  const [batchLabel, setBatchLabel] = useState("")
  const [status, setStatus] = useState<CourseStatus>("active")
  // Whether the admin chose the status. Keeping the draft in step with a status that moved elsewhere is display only; it is not an edit and is not sent.
  const [statusEdited, setStatusEdited] = useState(false)
  const [errors, setErrors] = useState<{ name?: string; capacity?: string }>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // The values the form opened with: only what differs from these is sent, so a field someone else changed meanwhile is not overwritten by a stale copy.
  const base = useRef<CourseRow | null>(null)

  useEffect(() => {
    if (!open || !course) return
    base.current = course
    setName(course.name)
    setCapacity(course.capacity === null ? "" : String(course.capacity))
    setDeliveryMode(course.deliveryMode)
    setBatchLabel(course.batchLabel ?? "")
    setStatus(course.status)
    setStatusEdited(false)
    setErrors({})
    setServerError(null)
  }, [open, course?.id])

  // If the course's status moves while the form is open, a draft that is no longer an allowed choice goes back to the current status; other fields stay.
  useEffect(() => {
    if (!course) return
    const allowed: CourseStatus[] = [
      course.status,
      ...nextCourseStatuses[course.status],
    ]
    setStatus((previous) =>
      allowed.includes(previous) ? previous : course.status
    )
  }, [course?.status])

  if (!course) return null
  const statusOptions = [
    course.status,
    ...nextCourseStatuses[course.status],
  ].map((value) => ({ value, label: courseStatusLabels[value] }))

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!course) return
    const n = name.trim().replace(/\s+/g, " ")
    const cap = capacity.trim()
    const next: { name?: string; capacity?: string } = {}
    if (!n) next.name = "Course name is required."
    let parsed: number | null = null
    if (cap) {
      parsed = Number(cap)
      // The enrolled count on screen is guidance only (it may be out of date); the server recounts under its lock and says if capacity is too low.
      if (!Number.isInteger(parsed) || parsed < 1)
        next.capacity =
          "Capacity is a whole number of 1 or more, or leave it blank."
    }
    const allowedStatuses: CourseStatus[] = [
      course.status,
      ...nextCourseStatuses[course.status],
    ]
    if (!allowedStatuses.includes(status)) {
      setStatus(course.status)
      setServerError(
        "The course's status changed while you were editing. Check the status and save again."
      )
      return
    }
    setErrors(next)
    if (Object.keys(next).length > 0) return
    setServerError(null)
    setSaving(true)
    try {
      const was = base.current ?? course
      const label = batchLabel.trim() || null
      const change: CourseEdit = {
        ...(n !== was.name ? { name: n } : {}),
        ...(parsed !== was.capacity ? { capacity: parsed } : {}),
        ...(deliveryMode !== was.deliveryMode ? { deliveryMode } : {}),
        ...(label !== (was.batchLabel ?? null) ? { batchLabel: label } : {}),
        ...(statusEdited && status !== course.status ? { status } : {}),
      }
      // Nothing changed: nothing to send.
      if (Object.keys(change).length > 0) await onSave(change, course.id)
      else onOpenChange(false)
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : "Could not save the course."
      )
    } finally {
      setSaving(false)
    }
  }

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
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>Edit course</DialogTitle>
          <DialogDescription>
            {course.subject.name} · {course.branch.name}
          </DialogDescription>
        </DialogHeader>

        <form
          id="course-edit-form"
          className="flex flex-col gap-4"
          onSubmit={handleSubmit}
          noValidate
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="course-name">Course name</Label>
            <Input
              id="course-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={errors.name ? true : undefined}
            />
            {errors.name ? (
              <p className="text-xs text-destructive">{errors.name}</p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="course-capacity">Capacity</Label>
              <Input
                id="course-capacity"
                inputMode="numeric"
                value={capacity}
                onChange={(event) => setCapacity(event.target.value)}
                placeholder="No limit"
                aria-invalid={errors.capacity ? true : undefined}
              />
              {errors.capacity ? (
                <p className="text-xs text-destructive">{errors.capacity}</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {course.activeEnrollments} enrolled now.
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="course-batch">Batch label</Label>
              <Input
                id="course-batch"
                value={batchLabel}
                onChange={(event) => setBatchLabel(event.target.value)}
                maxLength={50}
                placeholder="e.g. 2027 A/L"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="course-delivery">Delivery mode</Label>
              <Select
                items={deliveryOptions}
                value={deliveryMode}
                onValueChange={(value) =>
                  setDeliveryMode((value ?? "physical") as DeliveryMode)
                }
              >
                <SelectTrigger id="course-delivery" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {deliveryOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="course-status">Status</Label>
              <Select
                items={statusOptions}
                value={status}
                onValueChange={(value) => {
                  setStatusEdited(true)
                  setStatus((value ?? course.status) as CourseStatus)
                }}
              >
                <SelectTrigger id="course-status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {serverError ? (
            <p role="alert" className="text-sm text-destructive">
              {serverError}
            </p>
          ) : null}

          <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Only an active course takes new enrolments. Closing stops them and
              can be undone; archiving is final and needs no active enrolments.
              The kind, learning mode, branch and subject cannot change once a
              course exists.
            </span>
          </div>
        </form>

        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="submit" form="course-edit-form" disabled={saving}>
            {saving ? "Saving" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
