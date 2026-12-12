import type { ReactNode } from "react"

/** The heading of a section of the student sheet: an icon and a title. The section puts its own action beside it. */
export function SectionTitle({
  icon,
  title,
}: {
  icon: ReactNode
  title: string
}) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-semibold">
      <span className="text-muted-foreground [&>svg]:size-4">{icon}</span>
      {title}
    </h3>
  )
}
