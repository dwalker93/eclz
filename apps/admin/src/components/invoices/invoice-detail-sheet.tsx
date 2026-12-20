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
  BanIcon,
  CalendarClockIcon,
  FileTextIcon,
  ListIcon,
  PlusIcon,
  WalletIcon,
} from "lucide-react"

import {
  InstallmentStatusBadge,
  InvoiceStatusBadge,
} from "@/components/invoices/invoice-status-badge"
import {
  groupItems,
  hasActivePayments,
  isAdjustable,
  itemText,
} from "@/hooks/invoices/invoice-view"
import type {
  InvoiceDetail,
  InvoiceItem,
  InvoicePayment,
  InvoiceRow,
} from "@/hooks/invoices/types"
import { useInvoiceDetail } from "@/hooks/invoices/use-invoices"
import { useOrganization } from "@/hooks/organization/use-organization"
import { formatInstant, formatMoney } from "@/hooks/payments/payment-view"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate } from "@/lib/students-data"

const kindLabel: Record<InvoiceItem["kind"], string> = {
  recurring_fee: "Recurring fee",
  package_fee: "Package fee",
  content: "Content",
  adjustment: "Adjustment",
  discount: "Discount",
}

const words = (s: string) => {
  const t = s.replace(/_/g, " ")
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/**
 * One invoice in full: the row the register holds, then its items, installments and payments from the server. The sheet keeps the invoice it was
 * opened with, so a correction that moves the invoice to another tab does not close it. Adjust and Cancel appear only for a caller the server says may
 * correct this invoice; a cancelled invoice has neither, and Cancel is not offered while a payment still counts toward it.
 */
export function InvoiceDetailSheet({
  invoice,
  open,
  onOpenChange,
  onAdjust,
  onCancel,
}: {
  invoice: InvoiceRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdjust: (invoice: InvoiceRow, items: InvoiceItem[]) => void
  onCancel: (invoice: InvoiceRow) => void
}) {
  const headerRef = useRef<HTMLDivElement>(null)
  const timeZone = useOrganization().data?.timezone ?? null
  const detail = useInvoiceDetail(open && invoice ? invoice.id : null)
  const d: InvoiceDetail | undefined =
    detail.data && invoice && detail.data.invoice.id === invoice.id ? detail.data : undefined
  // Once the server's own copy has loaded it is the source of the standing and totals: the row may be older than a correction just made.
  const shown: InvoiceRow | null = d ? d.invoice : invoice

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
      >
        {shown ? (
          <>
            <SheetHeader
              ref={headerRef}
              tabIndex={-1}
              className="border-b p-6 pr-14 outline-none"
            >
              <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                <FileTextIcon className="size-5" aria-hidden="true" />
                {formatMoney(shown.total)}
                <InvoiceStatusBadge status={shown.status} />
              </SheetTitle>
              <SheetDescription>
                {shown.studentName} · {shown.studentNo} · {shown.branchName}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <Section icon={<FileTextIcon />} title="Invoice">
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                  <Item label="Student" value={`${shown.studentName} · ${shown.studentNo}`} />
                  <Item label="Branch" value={shown.branchName} />
                  <Item label="Issued" value={formatDisplayDate(shown.issuedOn)} />
                  <Item label="Due" value={formatDisplayDate(shown.dueDate)} />
                  <Item label="Charges" value={formatMoney(shown.subtotal)} />
                  <Item label="Discounts" value={formatMoney(shown.discountTotal)} />
                  <Item label="Total" value={formatMoney(shown.total)} />
                  <Item label="Paid" value={formatMoney(shown.amountPaid)} />
                  <Item
                    label="Balance"
                    value={<span className="font-medium">{formatMoney(shown.balance)}</span>}
                  />
                </dl>
              </Section>

              {detail.isError && !d ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center gap-3 text-sm text-destructive"
                >
                  <span>
                    {detail.error instanceof ApiError
                      ? detail.error.message
                      : "Could not load the items and payments."}
                  </span>
                  <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>
                    Try again
                  </Button>
                </div>
              ) : !d ? (
                <div role="status" className="flex flex-col gap-2">
                  <span className="sr-only">Loading the items and payments…</span>
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              ) : (
                <>
                  <ItemsSection items={d.items} />
                  {d.installments.length > 0 ? (
                    <Section icon={<CalendarClockIcon />} title="Installments">
                      <ul className="flex flex-col divide-y rounded-lg border">
                        {d.installments.map((i) => (
                          <li
                            key={i.seq}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                          >
                            <div className="flex flex-col">
                              <span className="font-medium">Installment {i.seq}</span>
                              <span className="text-xs text-muted-foreground">
                                Due {formatDisplayDate(i.dueDate)} · paid {formatMoney(i.amountPaid)}
                              </span>
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="tabular-nums">{formatMoney(i.amount)}</span>
                              <InstallmentStatusBadge status={i.status} />
                            </div>
                          </li>
                        ))}
                      </ul>
                    </Section>
                  ) : null}
                  <PaymentsSection payments={d.payments} timeZone={timeZone} />
                  <Actions
                    detail={d}
                    onAdjust={() => onAdjust(d.invoice, d.items)}
                    onCancel={() => onCancel(d.invoice)}
                  />
                </>
              )}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function Actions({
  detail,
  onAdjust,
  onCancel,
}: {
  detail: InvoiceDetail
  onAdjust: () => void
  onCancel: () => void
}) {
  if (!detail.canAdjust || !isAdjustable(detail.invoice.status)) return null
  const blocked = hasActivePayments(detail.payments)
  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      {blocked ? (
        <p className="text-xs text-muted-foreground">
          This invoice cannot be cancelled while payments count toward it. Void
          them first.
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {!blocked ? (
          <Button variant="destructive" onClick={onCancel}>
            <BanIcon data-icon="inline-start" />
            Cancel invoice
          </Button>
        ) : null}
        <Button onClick={onAdjust}>
          <PlusIcon data-icon="inline-start" />
          Adjust
        </Button>
      </div>
    </div>
  )
}

function ItemsSection({ items }: { items: InvoiceItem[] }) {
  const groups = groupItems(items)
  return (
    <Section icon={<ListIcon />} title="Items">
      {groups.length === 0 ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          No items.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {groups.map(({ item, reductions }) => (
            <li key={item.id} className="flex flex-col px-4 py-3 text-sm">
              <ItemLine item={item} />
              {reductions.length > 0 ? (
                <ul className="mt-2 flex flex-col gap-1.5 border-l-2 pl-3">
                  {reductions.map((r) => (
                    <li key={r.id}>
                      <ItemLine item={r} reduction />
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

function ItemLine({ item, reduction }: { item: InvoiceItem; reduction?: boolean }) {
  const cancelled = item.cancelledAt !== null
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex flex-col">
        <span className={cancelled ? "text-muted-foreground line-through" : reduction ? "" : "font-medium"}>
          {itemText(item)}
        </span>
        <span className="text-xs text-muted-foreground">
          {kindLabel[item.kind]}
          {item.courseName ? ` · ${item.courseName}` : ""}
          {item.periodStart && item.periodEnd
            ? ` · ${formatDisplayDate(item.periodStart)} to ${formatDisplayDate(item.periodEnd)}`
            : ""}
          {cancelled ? " · cancelled" : ""}
        </span>
      </div>
      <span className={cancelled ? "text-muted-foreground tabular-nums line-through" : "tabular-nums"}>
        {formatMoney(item.amount)}
      </span>
    </div>
  )
}

function PaymentsSection({
  payments,
  timeZone,
}: {
  payments: InvoicePayment[]
  timeZone: string | null
}) {
  return (
    <Section icon={<WalletIcon />} title="Payments">
      {payments.length === 0 ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          No payment has been allocated to this invoice.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 px-4 py-3 text-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col">
                  <span className="font-medium">
                    {p.methodName}
                    {p.referenceNo ? ` · ${p.referenceNo}` : ""}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Submitted {formatInstant(p.submittedAt, timeZone)} · {words(p.status)}
                  </span>
                </div>
                <span className="tabular-nums">{formatMoney(p.amount)}</span>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
                <span>
                  Counts toward this invoice{" "}
                  <span className="tabular-nums text-foreground">{formatMoney(p.allocated)}</span>
                </span>
                {Number(p.reversed) > 0 ? (
                  <span>
                    Reversed{" "}
                    <span className="tabular-nums text-foreground">{formatMoney(p.reversed)}</span>
                  </span>
                ) : null}
              </div>
              {p.receipts.length > 0 ? (
                <ul className="flex flex-wrap gap-2" aria-label="Receipts">
                  {p.receipts.map((r) => (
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
            </li>
          ))}
        </ul>
      )}
    </Section>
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
