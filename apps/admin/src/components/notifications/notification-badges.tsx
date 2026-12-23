import { Badge } from "@workspace/ui/components/badge"
import { cn } from "@workspace/ui/lib/utils"
import {
  BellIcon,
  BellRingIcon,
  CheckCircle2Icon,
  CircleHelpIcon,
  Clock3Icon,
  MailIcon,
  MessageSquareIcon,
  XCircleIcon,
} from "lucide-react"

import { channelLabels, statusLabels } from "@/hooks/notifications/notification-view"
import type { Channel, Status } from "@/hooks/notifications/types"

const channelConfig: Record<
  Channel,
  { icon: typeof MailIcon; className: string }
> = {
  in_app: {
    icon: BellIcon,
    className: "border-sky-600/20 bg-sky-500/10 text-sky-700 dark:border-sky-400/20 dark:text-sky-400",
  },
  email: {
    icon: MailIcon,
    className: "border-border bg-muted/60 text-muted-foreground",
  },
  sms: {
    icon: MessageSquareIcon,
    className: "border-border bg-muted/60 text-muted-foreground",
  },
  push: {
    icon: BellRingIcon,
    className: "border-border bg-muted/60 text-muted-foreground",
  },
}

const statusConfig: Record<
  Status,
  { icon: typeof CheckCircle2Icon; className: string }
> = {
  queued: {
    icon: Clock3Icon,
    className:
      "border-amber-600/20 bg-amber-500/10 text-amber-700 dark:border-amber-400/20 dark:text-amber-400",
  },
  sent: {
    icon: CheckCircle2Icon,
    className:
      "border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-400",
  },
  sending: {
    icon: Clock3Icon,
    className: "border-sky-600/20 bg-sky-500/10 text-sky-700 dark:border-sky-400/20 dark:text-sky-400",
  },
  unconfirmed: {
    icon: CircleHelpIcon,
    className: "border-amber-600/30 bg-amber-500/15 text-amber-800 dark:border-amber-400/30 dark:text-amber-300",
  },
  failed: {
    icon: XCircleIcon,
    className:
      "border-destructive/25 bg-destructive/10 text-destructive dark:border-destructive/40",
  },
}

export function NotificationChannelBadge({
  channel,
  className,
}: {
  channel: Channel
  className?: string
}) {
  const config = channelConfig[channel]
  const Icon = config.icon

  return (
    <Badge
      variant="outline"
      className={cn("gap-1.5 rounded-full", config.className, className)}
    >
      <Icon aria-hidden="true" />
      {channelLabels[channel]}
    </Badge>
  )
}

export function NotificationStatusBadge({
  status,
  className,
}: {
  status: Status
  className?: string
}) {
  const config = statusConfig[status]
  const Icon = config.icon

  return (
    <Badge
      variant="outline"
      className={cn("gap-1.5 rounded-full", config.className, className)}
    >
      <Icon aria-hidden="true" />
      {statusLabels[status]}
    </Badge>
  )
}
