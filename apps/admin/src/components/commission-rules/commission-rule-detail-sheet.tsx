"use client"

import { useEffect, useRef, useState } from "react"
import type { FormEvent, ReactNode } from "react"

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
  CoinsIcon,
  HistoryIcon,
  PlusIcon,
  StopCircleIcon,
  TargetIcon,
  Trash2Icon,
  UserRoundIcon,
} from "lucide-react"

import {
  CommissionCalcTypeBadge,
  CommissionScopeBadge,
  CommissionStatusBadge,
} from "@/components/commission-rules/commission-rule-badge"
import {
  Field,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { OrganizationDayStatus } from "@/components/organization/organization-day-gate"
import {
  defaultEndDay,
  canShorten,
  validateEndDay,
} from "@/hooks/commission-rules/commission-rule-form"
import {
  calcTypeHints,
  rateText,
  scopeKindOf,
  scopeText,
} from "@/hooks/commission-rules/commission-rule-view"
import type { CommissionRuleRow } from "@/hooks/commission-rules/types"
import {
  useDeleteCommissionRule,
  useEndCommissionRule,
} from "@/hooks/commission-rules/use-commission-rule-mutations"
import {
  dayBlocksSubmit,
  useOrganizationDay,
} from "@/hooks/organization/use-organization-day"
import { useOrganization } from "@/hooks/organization/use-organization"
import { createdOn } from "@/hooks/students/student-directory"
import { formatDisplayDate } from "@/lib/students-data"

type CommissionRuleDetailSheetProps = {
  rule: CommissionRuleRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Whether the commissions module is on: ending, deleting and adding need it (reading does not). */
  canChange: boolean
  onNotice: (message: string) => void
  /** Opens the add dialog filled in from this rule. */
  onAddRate: (rule: CommissionRuleRow) => void
}

/**
 * One rule in full, from the row the list already holds, with End, Delete and "Add a new rate". Nothing here can be edited: a rate is never changed, so past
 * earnings keep the rule they were calculated with.
 */
export function CommissionRuleDetailSheet({
  rule,
  open,
  onOpenChange,
  canChange,
  onNotice,
  onAddRate,
}: CommissionRuleDetailSheetProps) {
  const headerRef = useRef<HTMLDivElement>(null)
  const [ending, setEnding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const organization = useOrganization()
  const ruleId = rule?.id ?? null
  // An End or Delete in progress belongs to the rule it was opened for: another rule, or none, starts without it.
  useEffect(() => {
    setEnding(false)
    setDeleting(false)
  }, [ruleId])
  const timeZone = organization.data?.timezone ?? null

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          initialFocus={headerRef}
          className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
        >
          {rule ? (
            <>
              <SheetHeader
                ref={headerRef}
                tabIndex={-1}
                className="border-b p-6 pr-14 outline-none"
              >
                <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                  <CoinsIcon className="size-5" aria-hidden="true" />
                  Commission rule
                  <CommissionStatusBadge status={rule.status} />
                </SheetTitle>
                <SheetDescription>
                  {rule.lecturerName} · {scopeText(rule)} ·{" "}
                  {rateText(rule.calcType, rule.commissionRate)}
                </SheetDescription>
              </SheetHeader>

              <div className="flex flex-col gap-6 p-6">
                <section className="flex flex-col gap-3">
                  <SectionHeading icon={<UserRoundIcon />} title="Lecturer" />
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <DetailField label="Name" value={rule.lecturerName} />
                  </dl>
                </section>

                <section className="flex flex-col gap-3">
                  <SectionHeading
                    icon={<TargetIcon />}
                    title="Applies to"
                    aside={<CommissionScopeBadge kind={scopeKindOf(rule)} />}
                  />
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <DetailField label="Scope" value={scopeText(rule)} />
                  </dl>
                </section>

                <section className="flex flex-col gap-3">
                  <SectionHeading
                    icon={<CoinsIcon />}
                    title="Rate"
                    aside={<CommissionCalcTypeBadge calcType={rule.calcType} />}
                  />
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <DetailField
                      label="The institute keeps"
                      value={rateText(rule.calcType, rule.commissionRate)}
                    />
                  </dl>
                  <p className="text-xs text-muted-foreground">
                    {calcTypeHints[rule.calcType]} The most specific rule that
                    is active on the day the payment is verified applies: course, then
                    subject and grade, then subject, then the lecturer&apos;s
                    default.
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
                      value={formatDisplayDate(rule.effectiveFrom)}
                    />
                    <DetailField
                      label="To (first day it no longer applies)"
                      value={
                        rule.effectiveTo
                          ? formatDisplayDate(rule.effectiveTo)
                          : "Open-ended"
                      }
                    />
                  </dl>
                </section>

                <section className="flex flex-col gap-3">
                  <SectionHeading icon={<HistoryIcon />} title="History" />
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <DetailField
                      label="Added"
                      value={
                        createdOn(rule.createdAt, timeZone)
                          ? formatDisplayDate(createdOn(rule.createdAt, timeZone)!)
                          : "—"
                      }
                    />
                  </dl>
                </section>

                <div className="flex flex-col gap-3 border-t pt-4">
                  <div className="flex flex-wrap gap-2">
                    {rule.status !== "ended" ? (
                      <Button
                        variant="outline"
                        onClick={() => setEnding(true)}
                        disabled={!canChange || !canShorten(rule)}
                      >
                        <StopCircleIcon data-icon="inline-start" />
                        End rule
                      </Button>
                    ) : null}
                    <Button
                      variant="outline"
                      onClick={() => onAddRate(rule)}
                      disabled={!canChange}
                    >
                      <PlusIcon data-icon="inline-start" />
                      Add a new rate for this scope
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setDeleting(true)}
                      disabled={!canChange}
                      className="text-destructive"
                    >
                      <Trash2Icon data-icon="inline-start" />
                      Delete rule
                    </Button>
                  </div>
                  {canChange && rule.status !== "ended" && !canShorten(rule) ? (
                    <p className="text-xs text-muted-foreground">
                      This rule already ends the day after it starts, so it cannot be shortened. Delete it if no earning has used it, or add the new rate for this scope.
                    </p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {canChange
                      ? "A rate is never edited. End the rule from the day the new rate should start, then add the new rate. Ending keeps the record, and earnings already calculated keep the rule they used. Deleting only works for a rule no earning has used."
                      : "The commissions module is off, so rules cannot be changed until it is switched on."}
                  </p>
                </div>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <EndRuleDialog
        rule={rule}
        open={ending && rule !== null}
        onOpenChange={setEnding}
        onEnded={(message) => {
          setEnding(false)
          // The rule leaves its tab: close the sheet, so a later filter change cannot bring it back open. The notice then shows on the page.
          onOpenChange(false)
          onNotice(message)
        }}
      />
      <DeleteRuleDialog
        rule={rule}
        open={deleting && rule !== null}
        onOpenChange={setDeleting}
        onDeleted={(message) => {
          setDeleting(false)
          onOpenChange(false)
          onNotice(message)
        }}
      />
    </>
  )
}

function EndRuleDialog({
  rule,
  open,
  onOpenChange,
  onEnded,
}: {
  rule: CommissionRuleRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEnded: (message: string) => void
}) {
  const [saving, setSaving] = useState(false)
  const day = useOrganizationDay()
  const scheduled =
    rule !== null && day.today !== null ? rule.effectiveFrom > day.today : false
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
            End rule
          </DialogTitle>
          <DialogDescription>
            {scheduled
              ? "This rule has not started. The earliest it can end is the day after it starts, so it will still apply for that one day."
              : "Choose the first day it no longer applies. The record stays, and earnings already calculated keep the rule they used."}
          </DialogDescription>
        </DialogHeader>
        {open && rule ? (
          day.today !== null ? (
            <>
              <OrganizationDayStatus day={day} />
              <EndForm
                rule={rule}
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
  rule,
  today,
  blocked,
  onSaving,
  onCancel,
  onEnded,
}: {
  rule: CommissionRuleRow
  today: string
  blocked: boolean
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onEnded: (message: string) => void
}) {
  const [to, setTo] = useState(() => defaultEndDay(rule, today))
  const [error, setError] = useState<string | undefined>()
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const end = useEndCommissionRule()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    setServerError(null)
    const problem = validateEndDay(to, rule)
    if (problem) return setError(problem)
    setError(undefined)
    inFlight.current = true
    setSaving(true)
    onSaving(true)
    try {
      await end.mutateAsync({ id: rule.id, effectiveTo: to })
      onEnded(
        `Rule ended for ${rule.lecturerName}. It stops applying on ${formatDisplayDate(to)}.`
      )
    } catch (caught) {
      setServerError(
        caught instanceof Error ? caught.message : "Could not end the rule."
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
        id="commission-rule-end-form"
        className="flex flex-col gap-4"
        onSubmit={submit}
        noValidate
      >
        <p className="text-sm">
          {rule.lecturerName} · {scopeText(rule)} ·{" "}
          {rateText(rule.calcType, rule.commissionRate)} · from{" "}
          {formatDisplayDate(rule.effectiveFrom)}
        </p>
        <Field
          id="cr-end"
          label="Ends on"
          required
          error={error}
          hint="The first day it no longer applies."
        >
          <Input
            id="cr-end"
            type="date"
            value={to}
            onChange={(event) => {
              setTo(event.target.value)
              setError(undefined)
              setServerError(null)
            }}
            disabled={saving}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "cr-end-error" : undefined}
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
          form="commission-rule-end-form"
          disabled={saving || blocked}
        >
          {saving ? "Saving…" : "End rule"}
        </Button>
      </DialogFooter>
    </>
  )
}

function DeleteRuleDialog({
  rule,
  open,
  onOpenChange,
  onDeleted,
}: {
  rule: CommissionRuleRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted: (message: string) => void
}) {
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const inFlight = useRef(false)
  const remove = useDeleteCommissionRule()
  // A refusal belongs to the confirmation it came from: it goes when the dialog closes, however that happens (Cancel, Escape, the rule changing).
  useEffect(() => {
    if (!open) setServerError(null)
  }, [open])
  function handleOpenChange(next: boolean) {
    if (!next && saving) return
    if (!next) setServerError(null)
    onOpenChange(next)
  }

  async function confirm() {
    if (inFlight.current || !rule) return
    setServerError(null)
    inFlight.current = true
    setSaving(true)
    try {
      await remove.mutateAsync(rule.id)
      onDeleted(`Rule deleted for ${rule.lecturerName}.`)
    } catch (caught) {
      setServerError(
        caught instanceof Error ? caught.message : "Could not delete the rule."
      )
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
    >
      <DialogContent
        showCloseButton={!saving}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2Icon className="size-4" aria-hidden="true" />
            Delete rule
          </DialogTitle>
          <DialogDescription>
            This removes the rule for good. It only works for a rule no earning
            has used; for any other, end the rule instead.
          </DialogDescription>
        </DialogHeader>
        {rule ? (
          <p className="text-sm">
            {rule.lecturerName} · {scopeText(rule)} ·{" "}
            {rateText(rule.calcType, rule.commissionRate)} · from{" "}
            {formatDisplayDate(rule.effectiveFrom)}
          </p>
        ) : null}
        <ServerError message={serverError} />
        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => void confirm()}
            disabled={saving}
          >
            {saving ? "Deleting…" : "Delete rule"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
