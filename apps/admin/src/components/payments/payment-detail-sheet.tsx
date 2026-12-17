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
import { Skeleton } from "@workspace/ui/components/skeleton"
import {
  BadgeCheckIcon,
  BanIcon,
  ReceiptIcon,
  UserRoundIcon,
  WalletIcon,
  XIcon,
} from "lucide-react"

import { PaymentMethodLabel } from "@/components/payments/payment-method-label"
import { PaymentStatusBadge } from "@/components/payments/payment-status-badge"
import { useOrganization } from "@/hooks/organization/use-organization"
import {
  bankText,
  formatInstant,
  formatMoney,
  itemText,
} from "@/hooks/payments/payment-view"
import type { PaymentRow } from "@/hooks/payments/types"
import { usePaymentDetail } from "@/hooks/payments/use-payments"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate } from "@/lib/students-data"

/**
 * One payment in full, from the row the register already holds plus its allocations and receipts from the server, with the actions that fit its
 * standing: a pending payment is verified or rejected, a verified one is voided. Nothing here is edited.
 */
export function PaymentDetailSheet({
  payment,
  open,
  onOpenChange,
  onVerify,
  onReject,
  onVoid,
}: {
  payment: PaymentRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onVerify: (payment: PaymentRow) => void
  onReject: (payment: PaymentRow) => void
  onVoid: (payment: PaymentRow) => void
}) {
  const headerRef = useRef<HTMLDivElement>(null)
  const timeZone = useOrganization().data?.timezone ?? null
  const detail = usePaymentDetail(open && payment ? payment.id : null)
  const d = detail.data

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
      >
        {payment ? (
          <>
            <SheetHeader
              ref={headerRef}
              tabIndex={-1}
              className="border-b p-6 pr-14 outline-none"
            >
              <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                <WalletIcon className="size-5" aria-hidden="true" />
                {formatMoney(payment.amount)}
                <PaymentStatusBadge status={payment.status} />
              </SheetTitle>
              <SheetDescription>
                {payment.studentName} · {payment.studentNo} ·{" "}
                {payment.branchName}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <Section icon={<UserRoundIcon />} title="Payment">
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                  <Item label="Student" value={`${payment.studentName} · ${payment.studentNo}`} />
                  <Item label="Branch" value={payment.branchName} />
                  <Item
                    label="Method"
                    value={<PaymentMethodLabel method={payment.methodType} />}
                  />
                  <Item label="Bank account" value={bankText(payment)} />
                  <Item label="Reference" value={payment.referenceNo ?? "—"} />
                  <Item
                    label="Paid on"
                    value={payment.paidOn ? formatDisplayDate(payment.paidOn) : "—"}
                  />
                  <Item
                    label="Submitted"
                    value={formatInstant(payment.submittedAt, timeZone)}
                  />
                  <Item
                    label="Submitted by"
                    value={d ? (d.submittedByName ?? "—") : <Skeleton className="h-4 w-24" />}
                  />
                  <Item
                    label="Payment slip"
                    value={
                      payment.hasSlip
                        ? "Uploaded (viewing slips is not available yet)"
                        : "None"
                    }
                  />
                </dl>
              </Section>

              {payment.status === "verified" || payment.status === "voided" ? (
                <Section icon={<BadgeCheckIcon />} title="Verification">
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <Item
                      label="Verified"
                      value={formatInstant(payment.verifiedAt, timeZone)}
                    />
                    <Item
                      label="Verified by"
                      value={d ? (d.verifiedByName ?? "—") : <Skeleton className="h-4 w-24" />}
                    />
                    <Item label="Receipt" value={payment.receiptNo ?? "—"} />
                  </dl>
                </Section>
              ) : null}

              {payment.status === "rejected" ? (
                <Section icon={<XIcon />} title="Rejected">
                  <p className="rounded-lg border p-4 text-sm">
                    {payment.rejectionReason ?? "No reason recorded."}
                  </p>
                </Section>
              ) : null}

              {payment.status === "voided" ? (
                <Section icon={<BanIcon />} title="Voided">
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <Item label="Voided" value={formatInstant(payment.voidedAt, timeZone)} />
                    <Item
                      label="Voided by"
                      value={d ? (d.voidedByName ?? "—") : <Skeleton className="h-4 w-24" />}
                    />
                    <div className="sm:col-span-2">
                      <Item label="Reason" value={payment.voidReason ?? "No reason recorded."} />
                    </div>
                  </dl>
                </Section>
              ) : null}

              <Section icon={<ReceiptIcon />} title="Allocations and receipts">
                {detail.isError ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center gap-3 text-sm text-destructive"
                  >
                    <span>
                      {detail.error instanceof ApiError
                        ? detail.error.message
                        : "Could not load the allocations."}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void detail.refetch()}
                    >
                      Try again
                    </Button>
                  </div>
                ) : !d ? (
                  <div role="status" className="flex flex-col gap-2">
                    <span className="sr-only">Loading the allocations…</span>
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-2/3" />
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {d.allocations.length === 0 ? (
                      <p className="rounded-lg border p-4 text-sm text-muted-foreground">
                        {payment.status === "pending_verification"
                          ? "Nothing is allocated until the payment is verified."
                          : "No allocations."}
                      </p>
                    ) : (
                      <ul className="flex flex-col divide-y rounded-lg border">
                        {d.allocations.map((a) => (
                          <li
                            key={a.id}
                            className="flex items-start justify-between gap-3 px-4 py-3 text-sm"
                          >
                            <div className="flex flex-col">
                              <span className={a.reversedAt ? "text-muted-foreground line-through" : "font-medium"}>
                                {itemText({ description: a.itemDescription, kind: a.itemKind })}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                Invoice due {formatDisplayDate(a.dueDate)}
                                {a.reversedAt
                                  ? ` · reversed ${formatInstant(a.reversedAt, timeZone)}`
                                  : ""}
                              </span>
                            </div>
                            <span className="tabular-nums">{formatMoney(a.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {d.receipts.length > 0 ? (
                      <ul className="flex flex-wrap gap-2" aria-label="Receipts">
                        {d.receipts.map((r) => (
                          <li key={r.id}>
                            <Badge
                              variant="outline"
                              className={r.status === "issued" ? "rounded-full" : "rounded-full text-muted-foreground line-through"}
                            >
                              {r.receiptNo}
                              {r.status === "issued" ? "" : " (void)"}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                )}
              </Section>

              {payment.status === "pending_verification" ? (
                <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                  <Button variant="outline" onClick={() => onReject(payment)}>
                    <XIcon data-icon="inline-start" />
                    Reject
                  </Button>
                  <Button onClick={() => onVerify(payment)}>
                    <BadgeCheckIcon data-icon="inline-start" />
                    Verify
                  </Button>
                </div>
              ) : null}
              {payment.status === "verified" ? (
                <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                  <Button variant="destructive" onClick={() => onVoid(payment)}>
                    <BanIcon data-icon="inline-start" />
                    Void payment
                  </Button>
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function Section({
  icon,
  title,
  children,
}: {
  icon: ReactNode
  title: string
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold [&>svg]:size-4 [&>svg]:text-muted-foreground">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  )
}

function Item({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{value}</dd>
    </div>
  )
}
