import { Badge } from "@workspace/ui/components/badge"
import { cn } from "@workspace/ui/lib/utils"
import {
  BadgeCheckIcon,
  BanIcon,
  CircleDollarSignIcon,
  ClockIcon,
  PercentIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react"

import { statusLabels } from "@/hooks/invoices/invoice-view"
import type { InvoiceInstallment, InvoiceStatus } from "@/hooks/invoices/types"

type BadgeConfig = { icon: LucideIcon; className: string }

const amber = "border-amber-600/20 bg-amber-500/10 text-amber-700 dark:border-amber-400/20 dark:text-amber-400"
const sky = "border-sky-600/20 bg-sky-500/10 text-sky-700 dark:border-sky-400/20 dark:text-sky-400"
const emerald = "border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-400"
const red = "border-red-600/20 bg-red-500/10 text-red-700 dark:border-red-400/20 dark:text-red-400"
const muted = "border-border bg-muted text-muted-foreground"

const invoiceStatusConfig: Record<InvoiceStatus, BadgeConfig> = {
  pending: { icon: ClockIcon, className: amber },
  partial: { icon: CircleDollarSignIcon, className: sky },
  paid: { icon: BadgeCheckIcon, className: emerald },
  overdue: { icon: TriangleAlertIcon, className: red },
  waived: { icon: PercentIcon, className: muted },
  cancelled: { icon: BanIcon, className: muted },
}

const installmentConfig: Record<InvoiceInstallment["status"], BadgeConfig> = {
  pending: invoiceStatusConfig.pending,
  partial: invoiceStatusConfig.partial,
  paid: invoiceStatusConfig.paid,
  overdue: invoiceStatusConfig.overdue,
}

function StatusBadge({ config, label, className }: { config: BadgeConfig; label: string; className?: string }) {
  const { icon: Icon, className: tone } = config
  return (
    <Badge variant="outline" className={cn("gap-1.5 rounded-full", tone, className)}>
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  )
}

export function InvoiceStatusBadge({ status, className }: { status: InvoiceStatus; className?: string }) {
  return <StatusBadge config={invoiceStatusConfig[status]} label={statusLabels[status]} className={className} />
}

export function InstallmentStatusBadge({ status, className }: { status: InvoiceInstallment["status"]; className?: string }) {
  return <StatusBadge config={installmentConfig[status]} label={statusLabels[status]} className={className} />
}
