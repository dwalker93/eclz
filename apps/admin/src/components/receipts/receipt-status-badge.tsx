import { Badge } from "@workspace/ui/components/badge"
import { cn } from "@workspace/ui/lib/utils"
import { BadgeCheckIcon, BanIcon } from "lucide-react"

import { statusLabels } from "@/hooks/receipts/receipt-view"
import type { ReceiptStatus } from "@/hooks/receipts/types"

const statusConfig: Record<ReceiptStatus, { icon: typeof BadgeCheckIcon; className: string }> = {
  issued: {
    icon: BadgeCheckIcon,
    className:
      "border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-400",
  },
  void: { icon: BanIcon, className: "border-destructive/20 bg-destructive/10 text-destructive" },
}

export function ReceiptStatusBadge({ status }: { status: ReceiptStatus }) {
  const { icon: Icon, className } = statusConfig[status]
  return (
    <Badge variant="outline" className={cn("gap-1.5 rounded-full", className)}>
      <Icon aria-hidden="true" />
      {statusLabels[status]}
    </Badge>
  )
}
