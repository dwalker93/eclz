"use client"

import { useRef } from "react"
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
  BadgeCheckIcon,
  CalendarClockIcon,
  InfoIcon,
  PencilIcon,
  PlusIcon,
  ReceiptTextIcon,
  TriangleAlertIcon,
  WalletIcon,
} from "lucide-react"

import {
  FeeBillingBadge,
  FeeStructureStatusBadge,
} from "@/components/fee-structures/fee-billing-badge"
import {
  billingTypeLabels,
  currentRate,
  formatAmount,
  frequencyLabels,
  overdueActionLabels,
  overdueFollowsOrganization,
  rateAppliesOn,
  structureStatus,
} from "@/hooks/fee-structures/fee-view"
import type {
  FeeRateRow,
  FeeStructureRow,
  InstallmentOptionRow,
} from "@/hooks/fee-structures/types"
import { courseStatusLabels } from "@/lib/courses-data"
import { formatDisplayDate } from "@/lib/students-data"

type FeeStructureDetailSheetProps = {
  structure: FeeStructureRow | null
  /** The organization's day, for the status badges and which rate is current. */
  today: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onEdit: (structure: FeeStructureRow) => void
  onAddRate: (structure: FeeStructureRow) => void
  onEndRate: (structure: FeeStructureRow, rate: FeeRateRow) => void
  onAddPlan: (structure: FeeStructureRow) => void
  onEditPlan: (structure: FeeStructureRow, plan: InstallmentOptionRow) => void
  onTogglePlan: (plan: InstallmentOptionRow) => void
  /** The id of the plan being switched on or off, so its button can wait. */
  busyPlanIds?: ReadonlySet<string>
}

export function FeeStructureDetailSheet({
  structure,
  today,
  open,
  onOpenChange,
  onEdit,
  onAddRate,
  onEndRate,
  onAddPlan,
  onEditPlan,
  onTogglePlan,
  busyPlanIds,
}: FeeStructureDetailSheetProps) {
  const headerRef = useRef<HTMLDivElement>(null)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
      >
        {structure ? (
          <>
            <SheetHeader
              ref={headerRef}
              tabIndex={-1}
              className="border-b p-6 pr-14 outline-none"
            >
              <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                {structure.name}
                {structure.isDefault ? (
                  <Badge variant="outline" className="rounded-full">
                    Default
                  </Badge>
                ) : null}
              </SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-2">
                {structure.course.name} · {structure.branch.name}
              </SheetDescription>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <FeeBillingBadge billingType={structure.billingType} />
                <FeeStructureStatusBadge
                  status={structureStatus(structure, today)}
                />
              </div>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <section className="flex flex-col gap-3">
                <SectionHeading
                  icon={<ReceiptTextIcon />}
                  title="Structure overview"
                />
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-3">
                  <ProfileField label="Fee name" value={structure.name} />
                  <ProfileField label="Course" value={structure.course.name} />
                  <ProfileField
                    label="Course status"
                    value={courseStatusLabels[structure.course.status]}
                  />
                  <ProfileField
                    label="Subject"
                    value={structure.course.subjectName}
                  />
                  <ProfileField label="Branch" value={structure.branch.name} />
                  <ProfileField
                    label="Grades"
                    value={
                      structure.course.grades.length > 0
                        ? structure.course.grades.map((g) => g.name).join(", ")
                        : "No grade link"
                    }
                  />
                  <ProfileField
                    label="Applies to"
                    value={structure.intake?.name ?? "The whole course"}
                  />
                  <ProfileField
                    label="Default"
                    value={
                      structure.isDefault
                        ? "Defaults onto new enrolments"
                        : "Optional structure"
                    }
                  />
                  <ProfileField
                    label="Active enrolments"
                    value={structure.activeEnrollments}
                  />
                  <ProfileField
                    label="Created"
                    value={formatDisplayDate(structure.createdAt.slice(0, 10))}
                  />
                </dl>
              </section>

              <section className="flex flex-col gap-3">
                <SectionHeading
                  icon={<WalletIcon />}
                  title="Billing"
                  aside={
                    <Badge variant="outline" className="rounded-full">
                      Current:{" "}
                      {(() => {
                        const rate = currentRate(structure, today)
                        return rate
                          ? `LKR ${formatAmount(rate.amount)}`
                          : "No rate"
                      })()}
                    </Badge>
                  }
                />
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                  <ProfileField
                    label="Billing type"
                    value={billingTypeLabels[structure.billingType]}
                  />
                  <ProfileField
                    label="Frequency"
                    value={
                      structure.frequency
                        ? frequencyLabels[structure.frequency]
                        : "Not applicable"
                    }
                  />
                  <ProfileField
                    label="Access duration"
                    value={
                      structure.billingType === "one_time_package"
                        ? structure.accessDurationMonths === null
                          ? "Lifetime access"
                          : `${structure.accessDurationMonths} months`
                        : "Follows the enrolment"
                    }
                  />
                  <ProfileField
                    label="Rates"
                    value={`${structure.rates.length} dated ${
                      structure.rates.length === 1 ? "rate" : "rates"
                    }`}
                  />
                </dl>
              </section>

              <section className="flex flex-col gap-3">
                <SectionHeading
                  icon={<CalendarClockIcon />}
                  title="Rates"
                  aside={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onAddRate(structure)}
                    >
                      <PlusIcon data-icon="inline-start" />
                      Add rate
                    </Button>
                  }
                />
                {structure.rates.length === 0 ? (
                  <div className="flex items-start gap-2 rounded-md border border-amber-600/20 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-800 dark:text-amber-300">
                    <TriangleAlertIcon
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      This fee has no rate. Enrolment and billing fail until one
                      is added.
                    </span>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full min-w-[560px] text-sm">
                      <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">Grade</th>
                          <th className="px-3 py-2 text-right font-medium">
                            Amount
                          </th>
                          <th className="px-3 py-2 font-medium">
                            Effective from
                          </th>
                          <th className="px-3 py-2 font-medium">
                            Effective to
                          </th>
                          <th className="px-3 py-2">
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {structure.rates.map((rate) => {
                          const isCurrent = rateAppliesOn(rate, today)
                          const ended =
                            rate.effectiveTo !== null &&
                            rate.effectiveTo <= today
                          const scheduled = rate.effectiveFrom > today
                          return (
                            <tr key={rate.id}>
                              <td className="px-3 py-2">
                                <span className="flex flex-wrap items-center gap-1.5">
                                  {rate.gradeName ?? "All grades"}
                                  {isCurrent ? (
                                    <Badge
                                      variant="outline"
                                      className="rounded-full border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-400"
                                    >
                                      Current
                                    </Badge>
                                  ) : scheduled ? (
                                    <Badge
                                      variant="outline"
                                      className="rounded-full border-amber-600/20 bg-amber-500/10 text-amber-700 dark:border-amber-400/20 dark:text-amber-400"
                                    >
                                      Scheduled
                                    </Badge>
                                  ) : null}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums">
                                LKR {formatAmount(rate.amount)}
                              </td>
                              <td className="px-3 py-2 text-muted-foreground">
                                {formatDisplayDate(rate.effectiveFrom)}
                              </td>
                              <td className="px-3 py-2 text-muted-foreground">
                                {rate.effectiveTo
                                  ? formatDisplayDate(rate.effectiveTo)
                                  : "Open-ended"}
                              </td>
                              <td className="px-3 py-2 text-right">
                                {ended ? null : (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => onEndRate(structure, rate)}
                                  >
                                    {scheduled ? "Remove" : "End"}
                                  </Button>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  The “effective to” day is the first day the rate no longer
                  applies. A student's grade rate wins over the all-grades rate.
                  Rates never overlap, and a rate is never edited: add a new one
                  from a date.
                </p>
              </section>

              <section className="flex flex-col gap-3">
                <SectionHeading
                  icon={<BadgeCheckIcon />}
                  title="Installment options"
                  aside={
                    structure.billingType === "one_time_package" ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onAddPlan(structure)}
                      >
                        <PlusIcon data-icon="inline-start" />
                        Add plan
                      </Button>
                    ) : (
                      <Badge variant="outline" className="rounded-full">
                        {structure.installmentOptions.length}
                      </Badge>
                    )
                  }
                />
                {structure.billingType !== "one_time_package" ? (
                  <div className="flex items-start gap-2 rounded-md border px-3 py-2.5 text-sm text-muted-foreground">
                    <InfoIcon
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      Recurring fees do not offer installment plans. Plans only
                      apply to one-time packages.
                    </span>
                  </div>
                ) : structure.installmentOptions.length === 0 ? (
                  <div className="flex items-start gap-2 rounded-md border px-3 py-2.5 text-sm text-muted-foreground">
                    <InfoIcon
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      No installment plan yet. Students pay the package in one
                      go.
                    </span>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full min-w-[620px] text-sm">
                      <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">Option</th>
                          <th className="px-3 py-2 text-right font-medium">
                            Count
                          </th>
                          <th className="px-3 py-2 text-right font-medium">
                            Down payment
                          </th>
                          <th className="px-3 py-2 text-right font-medium">
                            Interval
                          </th>
                          <th className="px-3 py-2 text-right font-medium">
                            Surcharge
                          </th>
                          <th className="px-3 py-2">
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {structure.installmentOptions.map((option) => (
                          <tr key={option.id}>
                            <td className="px-3 py-2">
                              <span className="flex flex-wrap items-center gap-1.5">
                                {option.name}
                                {!option.isActive ? (
                                  <Badge
                                    variant="outline"
                                    className="rounded-full text-muted-foreground"
                                  >
                                    Inactive
                                  </Badge>
                                ) : null}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {option.installmentCount}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {Number(option.downPaymentPercent)}%
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {option.intervalDays} days
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {Number(option.surchargePercent)}%
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => onEditPlan(structure, option)}
                              >
                                Edit
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busyPlanIds?.has(option.id) ?? false}
                                onClick={() => onTogglePlan(option)}
                              >
                                {option.isActive ? "Switch off" : "Switch on"}
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="flex flex-col gap-3">
                <SectionHeading
                  icon={<TriangleAlertIcon />}
                  title="Overdue behavior"
                />
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                  <ProfileField
                    label="Grace days"
                    value={
                      structure.overdueGraceDays === null
                        ? overdueFollowsOrganization
                        : `${structure.overdueGraceDays} days`
                    }
                  />
                  <ProfileField
                    label="Action"
                    value={
                      structure.overdueAction === null
                        ? overdueFollowsOrganization
                        : overdueActionLabels[structure.overdueAction]
                    }
                  />
                </dl>
              </section>

              <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
                <InfoIcon
                  className="mt-0.5 size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  A fee structure belongs to a course or class. Only its default
                  structure is given to new enrolments automatically; any other
                  structure is used only when chosen for an enrolment. Invoices
                  already issued are never changed by a new rate. Per-student
                  alternatives and discounts live on the Fee Exceptions module.
                </span>
              </div>
            </div>

            <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t bg-popover p-4">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Button onClick={() => onEdit(structure)}>
                <PencilIcon data-icon="inline-start" />
                Edit structure
              </Button>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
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
