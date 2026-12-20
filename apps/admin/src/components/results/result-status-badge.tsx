import { Badge } from "@workspace/ui/components/badge"
import { cn } from "@workspace/ui/lib/utils"
import { BadgeCheckIcon, CircleDashedIcon, ClockIcon } from "lucide-react"

import { sourceLabels, stateLabels } from "@/hooks/results/results-view"
import type { ResultSource, ResultState } from "@/hooks/results/types"

const stateStyle: Record<ResultState, { icon: typeof ClockIcon; className: string }> = {
  released: { icon: BadgeCheckIcon, className: "border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-400" },
  unreleased: { icon: ClockIcon, className: "border-amber-600/20 bg-amber-500/10 text-amber-700 dark:border-amber-400/20 dark:text-amber-400" },
  not_entered: { icon: CircleDashedIcon, className: "text-muted-foreground" },
}

/** Whether a student's result has been released, is waiting, or has not been entered yet. */
export function ResultStateBadge({ state }: { state: ResultState }) {
  const { icon: Icon, className } = stateStyle[state]
  return (
    <Badge variant="outline" className={cn("gap-1 rounded-full", className)}>
      <Icon className="size-3" aria-hidden="true" />
      {stateLabels[state]}
    </Badge>
  )
}

/** Where a result came from: the attempts, entered by hand, or changed by hand after release. */
export function ResultSourceBadge({ source }: { source: ResultSource | null }) {
  if (source === null) return <span className="text-sm text-muted-foreground">–</span>
  return (
    <Badge variant="outline" className={cn("rounded-full", source === "manual_override" ? "border-amber-600/20 text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
      {sourceLabels[source]}
    </Badge>
  )
}
