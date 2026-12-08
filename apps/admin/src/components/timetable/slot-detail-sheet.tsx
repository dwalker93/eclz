"use client"

import { useRef, useState } from "react"
import type { ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import {
  CalendarClockIcon,
  InfoIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react"

import { weekdayName } from "@/hooks/timetable/slot-view"
import type { SlotRow } from "@/hooks/timetable/types"
import { useDeleteSlot } from "@/hooks/timetable/use-slot-mutations"
import {
  courseKindLabels,
  deliveryModeLabels,
  formatTimeValue,
} from "@/lib/courses-data"

type SlotDetailSheetProps = {
  slot: SlotRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEdit: (slot: SlotRow) => void
  onDeleted: (message: string) => void
}

export function SlotDetailSheet({
  slot,
  open,
  onOpenChange,
  onEdit,
  onDeleted,
}: SlotDetailSheetProps) {
  const headerRef = useRef<HTMLDivElement>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)
  const remove = useDeleteSlot()

  function close(next: boolean) {
    if (!next && remove.isPending) return
    if (!next) {
      setConfirming(false)
      setError(null)
    }
    onOpenChange(next)
  }

  async function confirmDelete() {
    if (!slot || inFlight.current) return
    inFlight.current = true
    setError(null)
    try {
      await remove.mutateAsync(slot.id)
      onDeleted(
        `${slot.course.name}: the ${weekdayName(slot.weekday)} slot was deleted. Dated sessions already made were not changed.`
      )
      setConfirming(false)
      onOpenChange(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the slot.")
    } finally {
      inFlight.current = false
    }
  }

  return (
    <Sheet open={open} onOpenChange={close}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
      >
        {slot ? (
          <>
            <SheetHeader
              ref={headerRef}
              tabIndex={-1}
              className="border-b p-6 pr-14 outline-none"
            >
              <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                {slot.course.name}
                <Badge variant="outline" className="rounded-full">
                  {courseKindLabels[slot.course.kind]}
                </Badge>
              </SheetTitle>
              <SheetDescription>
                {weekdayName(slot.weekday)} · {formatTimeValue(slot.startsAt)} –{" "}
                {formatTimeValue(slot.endsAt)} · {slot.branch.name}
                {slot.room ? ` · Room ${slot.room}` : ""}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <section className="flex flex-col gap-3">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <CalendarClockIcon
                    className="size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  Recurring slot
                </h3>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-3">
                  <ProfileField label="Course" value={slot.course.name} />
                  <ProfileField
                    label="Kind"
                    value={courseKindLabels[slot.course.kind]}
                  />
                  <ProfileField
                    label="Subject"
                    value={slot.course.subjectName}
                  />
                  <ProfileField label="Branch" value={slot.branch.name} />
                  <ProfileField
                    label="Grades"
                    value={
                      slot.course.grades.length > 0
                        ? slot.course.grades.map((g) => g.name).join(", ")
                        : "No grade link"
                    }
                  />
                  <ProfileField
                    label="Delivery"
                    value={deliveryModeLabels[slot.course.deliveryMode]}
                  />
                  <ProfileField
                    label="Teacher"
                    value={
                      slot.course.lecturers.length > 0
                        ? slot.course.lecturers
                            .map((l) => l.fullName)
                            .join(", ")
                        : "No teacher assigned"
                    }
                  />
                  {slot.course.kind === "program" ? (
                    <ProfileField
                      label="Intake"
                      value={slot.intake ? slot.intake.name : "All intakes"}
                    />
                  ) : null}
                  <ProfileField
                    label="Course status"
                    value={slot.course.status}
                  />
                  <ProfileField label="Day" value={weekdayName(slot.weekday)} />
                  <ProfileField
                    label="Time"
                    value={`${formatTimeValue(slot.startsAt)} – ${formatTimeValue(slot.endsAt)}`}
                  />
                  <ProfileField
                    label="Room"
                    value={slot.room ? slot.room : "Not set"}
                  />
                </dl>
              </section>

              <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2.5 text-sm text-muted-foreground">
                <InfoIcon
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  A weekly slot is a recurring template. It is not a dated
                  session and marks no attendance. A slot never overlaps another
                  slot of the same class, a room of the same branch already in
                  use, or a teacher already teaching another class.
                </span>
              </div>

              {confirming ? (
                <div
                  role="alert"
                  className="flex flex-col gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm"
                >
                  <p>
                    Delete the {weekdayName(slot.weekday)}{" "}
                    {formatTimeValue(slot.startsAt)} slot of {slot.course.name}?
                    Dated sessions already made stay as they are.
                  </p>
                  {error ? <p className="text-destructive">{error}</p> : null}
                  <div className="flex gap-2">
                    <Button
                      variant="destructive"
                      onClick={confirmDelete}
                      disabled={remove.isPending}
                    >
                      {remove.isPending ? "Deleting…" : "Delete slot"}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setConfirming(false)
                        setError(null)
                      }}
                      disabled={remove.isPending}
                    >
                      Keep it
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t bg-popover p-4">
              <Button variant="outline" onClick={() => close(false)}>
                Close
              </Button>
              <Button
                variant="outline"
                onClick={() => setConfirming(true)}
                disabled={confirming}
              >
                <Trash2Icon data-icon="inline-start" />
                Delete
              </Button>
              <Button
                disabled={remove.isPending}
                onClick={() => {
                  if (inFlight.current) return
                  onEdit(slot)
                }}
              >
                <PencilIcon data-icon="inline-start" />
                Edit slot
              </Button>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function ProfileField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="text-sm">{value}</dd>
    </div>
  )
}
