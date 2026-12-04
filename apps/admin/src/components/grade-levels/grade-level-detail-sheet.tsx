"use client"

import { useRef } from "react"
import type { ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import {
  LayersIcon,
  TriangleAlertIcon,
} from "lucide-react"

import { GradeStageBadge } from "@/components/grade-levels/grade-stage-badge"
import type { GradeLevelRow } from "@/hooks/grade-levels/types"

type GradeLevelDetailSheetProps = {
  gradeLevel: GradeLevelRow | null
  previousName: string | null
  nextName: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function GradeLevelDetailSheet({
  gradeLevel,
  previousName,
  nextName,
  open,
  onOpenChange,
}: GradeLevelDetailSheetProps) {
  const headerRef = useRef<HTMLDivElement>(null)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
      >
        {gradeLevel ? (
          <>
            <SheetHeader
              ref={headerRef}
              tabIndex={-1}
              className="border-b p-6 pr-14 outline-none"
            >
              <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                {gradeLevel.name}
                <GradeStageBadge stage={gradeLevel.stage} />
              </SheetTitle>
              <SheetDescription>
                Ordinal {gradeLevel.ordinal} of the promotion order ·{" "}
                {gradeLevel.studentCount}{" "}
                {gradeLevel.studentCount === 1 ? "student" : "students"} ·{" "}
                {gradeLevel.courseCount}{" "}
                {gradeLevel.courseCount === 1 ? "course" : "courses"}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <section className="flex flex-col gap-3">
                <SectionHeading icon={<LayersIcon />} title="Overview" />
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-3">
                  <ProfileField label="Name" value={gradeLevel.name} />
                  <ProfileField
                    label="Stage"
                    value={<GradeStageBadge stage={gradeLevel.stage} />}
                  />
                  <ProfileField
                    label="Ordinal"
                    value={String(gradeLevel.ordinal)}
                  />
                  <ProfileField
                    label="Previous grade"
                    value={previousName ?? "None (first)"}
                  />
                  <ProfileField
                    label="Next grade"
                    value={nextName ?? "None (highest)"}
                  />
                  <ProfileField
                    label="Courses"
                    value={String(gradeLevel.courseCount)}
                  />
                </dl>
                <p className="text-xs text-muted-foreground">
                  Display order and the next grade used by promotion both come
                  from the ordinal. Counts are derived (active students whose
                  current grade this is, and courses that are not archived),
                  not stored on the grade level row.
                </p>
              </section>

              <div className="flex items-start gap-2 rounded-md border border-amber-600/20 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-800 dark:text-amber-300">
                <TriangleAlertIcon
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  The order is fixed once set: promotion proposes the next
                  grade in ordinal order. The lists of students and courses in
                  this grade come with the Students and Courses pages.
                </span>
              </div>
            </div>

            <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t bg-popover p-4">
              <span className="text-xs text-muted-foreground">
                Edit the name or stage from the directory
              </span>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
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
