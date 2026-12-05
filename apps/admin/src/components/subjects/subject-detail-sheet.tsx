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
import { LibraryBigIcon } from "lucide-react"

import type { SubjectRow } from "@/hooks/subjects/types"

type SubjectDetailSheetProps = {
  subject: SubjectRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function SubjectDetailSheet({
  subject,
  open,
  onOpenChange,
}: SubjectDetailSheetProps) {
  const headerRef = useRef<HTMLDivElement>(null)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
      >
        {subject ? (
          <>
            <SheetHeader
              ref={headerRef}
              tabIndex={-1}
              className="border-b p-6 pr-14 outline-none"
            >
              <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                {subject.name}
                {subject.code ? (
                  <Badge variant="outline" className="rounded-full">
                    {subject.code}
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="rounded-full text-muted-foreground"
                  >
                    No code
                  </Badge>
                )}
              </SheetTitle>
              <SheetDescription>
                {subject.courseCount}{" "}
                {subject.courseCount === 1 ? "course" : "courses"} (
                {subject.classCount}{" "}
                {subject.classCount === 1 ? "class" : "classes"},{" "}
                {subject.programCount}{" "}
                {subject.programCount === 1 ? "program" : "programs"})
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <section className="flex flex-col gap-3">
                <SectionHeading icon={<LibraryBigIcon />} title="Overview" />
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                  <ProfileField label="Name" value={subject.name} />
                  <ProfileField
                    label="Code"
                    value={subject.code ?? "No code set"}
                  />
                  <ProfileField
                    label="Classes"
                    value={String(subject.classCount)}
                  />
                  <ProfileField
                    label="Programs"
                    value={String(subject.programCount)}
                  />
                </dl>
                <p className="text-xs text-muted-foreground">
                  Counts are for courses that are not archived, across every
                  branch. The Courses page lists only the branches you are
                  assigned to, so it may omit some of the courses counted here.
                </p>
              </section>
            </div>

            <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t bg-popover p-4">
              <span className="text-xs text-muted-foreground">
                Subject record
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

function ProfileField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="truncate text-sm" title={value}>
        {value}
      </dd>
    </div>
  )
}
