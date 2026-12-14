"use client"

import { useRef, useState } from "react"
import type { FormEvent, ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import {
  CalendarRangeIcon,
  PercentIcon,
  ShieldCheckIcon,
  StopCircleIcon,
  UserRoundIcon,
} from "lucide-react"

import {
  FeeExceptionKindBadge,
  FeeExceptionStatusBadge,
} from "@/components/fee-exceptions/fee-exception-status-badge"
import {
  Field,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { OrganizationDayStatus } from "@/components/organization/organization-day-gate"
import {
  defaultEndDay,
  hasEndDay,
  validateEndDay,
} from "@/hooks/fee-exceptions/fee-exception-form"
import { effectText } from "@/hooks/fee-exceptions/fee-exception-view"
import type { FeeExceptionRow } from "@/hooks/fee-exceptions/types"
import { useEndFeeException } from "@/hooks/fee-exceptions/use-fee-exception-mutations"
import {
  dayBlocksSubmit,
  useOrganizationDay,
} from "@/hooks/organization/use-organization-day"
import { useOrganization } from "@/hooks/organization/use-organization"
import { createdOn } from "@/hooks/students/student-directory"
import { formatDisplayDate } from "@/lib/students-data"

type FeeExceptionDetailSheetProps = {
  exception: FeeExceptionRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Whether the fee exceptions module is on: ending needs it (reading does not). */
  canEnd: boolean
  onNotice: (message: string) => void
}

/** One exception in full, from the row the list already holds, with the End action. Nothing here can be edited: an exception is added or ended. */
export function FeeExceptionDetailSheet({
  exception,
  open,
  onOpenChange,
  canEnd,
  onNotice,
}: FeeExceptionDetailSheetProps) {
  const headerRef = useRef<HTMLDivElement>(null)
  const [ending, setEnding] = useState(false)
  const organization = useOrganization()
  const timeZone = organization.data?.timezone ?? null

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          initialFocus={headerRef}
          className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
        >
          {exception ? (
            <>
              <SheetHeader
                ref={headerRef}
                tabIndex={-1}
                className="border-b p-6 pr-14 outline-none"
              >
                <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                  <PercentIcon className="size-5" aria-hidden="true" />
                  Fee exception
                  <FeeExceptionStatusBadge status={exception.status} />
                </SheetTitle>
                <SheetDescription>
                  {exception.studentName} · {exception.courseName} ·{" "}
                  {effectText(exception)}
                </SheetDescription>
              </SheetHeader>

              <div className="flex flex-col gap-6 p-6">
                <section className="flex flex-col gap-3">
                  <SectionHeading
                    icon={<UserRoundIcon />}
                    title="Enrolment"
                    aside={
                      <Badge variant="outline" className="rounded-full">
                        {exception.branchName}
                      </Badge>
                    }
                  />
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <DetailField
                      label="Student"
                      value={`${exception.studentName} · ${exception.studentNo}`}
                    />
                    <DetailField label="Course" value={exception.courseName} />
                  </dl>
                </section>

                <section className="flex flex-col gap-3">
                  <SectionHeading
                    icon={<PercentIcon />}
                    title="Effect"
                    aside={<FeeExceptionKindBadge kind={exception.kind} />}
                  />
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <DetailField
                      label={
                        exception.kind === "discount"
                          ? "Discount"
                          : "Billed on fee option"
                      }
                      value={
                        exception.kind === "discount"
                          ? effectText(exception)
                          : (exception.alternateFeeName ?? "—")
                      }
                    />
                  </dl>
                  <p className="text-xs text-muted-foreground">
                    {exception.kind === "discount"
                      ? "Shown on the invoice as its own negative line against the fee item, so the list price and the discount are both visible."
                      : "The enrolment keeps its own fee option; billing uses this one while the exception applies."}
                  </p>
                </section>

                <section className="flex flex-col gap-3">
                  <SectionHeading
                    icon={<CalendarRangeIcon />}
                    title="Effective dates"
                  />
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <DetailField
                      label="From"
                      value={formatDisplayDate(exception.effectiveFrom)}
                    />
                    <DetailField
                      label="To (first day it no longer applies)"
                      value={
                        exception.effectiveTo
                          ? formatDisplayDate(exception.effectiveTo)
                          : "Open-ended"
                      }
                    />
                  </dl>
                </section>

                <section className="flex flex-col gap-3">
                  <SectionHeading
                    icon={<ShieldCheckIcon />}
                    title="Reason and history"
                  />
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <DetailField label="Reason" value={exception.reason} />
                    </div>
                    <DetailField
                      label="Added by"
                      value={`${exception.createdByName ?? "—"} · ${formatDisplayDate(createdOn(exception.createdAt, timeZone))}`}
                    />
                    {exception.endedByName ? (
                      <DetailField
                        label="Ended by"
                        value={exception.endedByName}
                      />
                    ) : null}
                  </dl>
                </section>

                {exception.status !== "ended" ? (
                  <div className="flex flex-col gap-2 border-t pt-4">
                    <div>
                      <Button
                        variant="outline"
                        onClick={() => setEnding(true)}
                        disabled={!canEnd || !hasEndDay(exception)}
                      >
                        <StopCircleIcon data-icon="inline-start" />
                        End exception
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {!canEnd
                        ? "The fee exceptions module is off, so exceptions cannot be ended until it is switched on."
                        : !hasEndDay(exception)
                          ? "This exception lasts a single day, so there is no earlier day to end it on."
                          : "Ending keeps the record and stops the exception applying from the day you choose. Invoices already issued never change."}
                    </p>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <EndExceptionDialog
        exception={exception}
        open={ending && exception !== null}
        onOpenChange={setEnding}
        onEnded={(message) => {
          setEnding(false)
          onNotice(message)
        }}
      />
    </>
  )
}

function EndExceptionDialog({
  exception,
  open,
  onOpenChange,
  onEnded,
}: {
  exception: FeeExceptionRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEnded: (message: string) => void
}) {
  const [saving, setSaving] = useState(false)
  const day = useOrganizationDay()
  const scheduled =
    exception !== null && day.today !== null
      ? exception.effectiveFrom > day.today
      : false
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
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <StopCircleIcon className="size-4" aria-hidden="true" />
            End exception
          </DialogTitle>
          <DialogDescription>
            {scheduled
              ? "This exception has not started. The earliest it can end is the day after it starts, so it will still apply for that one day."
              : "Choose the first day it no longer applies. The record stays, and invoices already issued never change."}
          </DialogDescription>
        </DialogHeader>
        {open && exception ? (
          day.today !== null ? (
            <>
              <OrganizationDayStatus day={day} />
              <EndForm
                exception={exception}
                today={day.today}
                blocked={dayBlocksSubmit(day)}
                onSaving={setSaving}
                onCancel={() => onOpenChange(false)}
                onEnded={onEnded}
              />
            </>
          ) : (
            <OrganizationDayStatus day={day} />
          )
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function EndForm({
  exception,
  today,
  blocked,
  onSaving,
  onCancel,
  onEnded,
}: {
  exception: FeeExceptionRow
  today: string
  blocked: boolean
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onEnded: (message: string) => void
}) {
  const [to, setTo] = useState(() => defaultEndDay(exception, today))
  const [error, setError] = useState<string | undefined>()
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const end = useEndFeeException()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const problem = validateEndDay(to, exception)
    if (problem) return setError(problem)
    setError(undefined)
    setServerError(null)
    inFlight.current = true
    setSaving(true)
    onSaving(true)
    try {
      await end.mutateAsync({ id: exception.id, effectiveTo: to })
      onEnded(
        `Exception ended for ${exception.studentName}. It stops applying on ${formatDisplayDate(to)}.`
      )
    } catch (caught) {
      setServerError(
        caught instanceof Error ? caught.message : "Could not end the exception."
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
        id="fee-exception-end-form"
        className="flex flex-col gap-4"
        onSubmit={submit}
        noValidate
      >
        <p className="text-sm">
          {exception.studentName} · {effectText(exception)} · from{" "}
          {formatDisplayDate(exception.effectiveFrom)}
        </p>
        <Field
          id="fex-end"
          label="Ends on"
          required
          error={error}
          hint="The first day it no longer applies."
        >
          <Input
            id="fex-end"
            type="date"
            value={to}
            onChange={(event) => {
              setTo(event.target.value)
              setError(undefined)
              setServerError(null)
            }}
            disabled={saving}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "fex-end-error" : undefined}
          />
        </Field>
        <ServerError message={serverError} />
      </form>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="fee-exception-end-form"
          disabled={saving || blocked}
        >
          {saving ? "Saving…" : "End exception"}
        </Button>
      </DialogFooter>
    </>
  )
}

function SectionHeading({
  icon,
  title,
  aside,
}: {
  icon: ReactNode
  title: string
  aside?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <span className="text-muted-foreground [&>svg]:size-4">{icon}</span>
        {title}
      </h3>
      {aside}
    </div>
  )
}

function DetailField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="text-sm break-words">{value}</dd>
    </div>
  )
}

