import type { ReactNode } from "react"

import { Avatar, AvatarFallback } from "@workspace/ui/components/avatar"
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
  BookOpenIcon,
  Link2Icon,
  MapPinIcon,
  UserRoundIcon,
} from "lucide-react"

import { LecturerPortalBadge } from "@/components/lecturers/lecturer-portal-badge"
import { LecturerPortalSection } from "@/components/lecturers/lecturer-portal-section"
import type { LecturerRow } from "@/hooks/lecturers/types"
import { getInitials } from "@/lib/students-data"

type LecturerDetailSheetProps = {
  lecturer: LecturerRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Present only when the signed-in staff member may change lecturers. */
  onEdit?: (lecturer: LecturerRow) => void
}

function formatCreated(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(new Date(iso))
}

export function LecturerDetailSheet({
  lecturer,
  open,
  onOpenChange,
  onEdit,
}: LecturerDetailSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:sm:max-w-xl"
      >
        {lecturer ? (
          <>
            <SheetHeader className="border-b p-6 pr-14">
              <div className="flex items-start gap-3">
                <Avatar size="lg" className="mt-0.5">
                  <AvatarFallback className="text-sm">
                    {getInitials(lecturer.fullName)}
                  </AvatarFallback>
                </Avatar>
                <div className="flex min-w-0 flex-col gap-1">
                  <SheetTitle className="text-lg">{lecturer.fullName}</SheetTitle>
                  <SheetDescription>
                    {lecturer.qualification ?? "No qualification recorded"}
                  </SheetDescription>
                  <LecturerPortalBadge
                    lecturer={lecturer}
                    className="mt-1 w-fit"
                  />
                </div>
              </div>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <section className="flex flex-col gap-3">
                <SectionHeading icon={<UserRoundIcon />} title="Profile" />
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                  <ProfileField
                    label="Qualification"
                    value={lecturer.qualification ?? "—"}
                  />
                  <ProfileField
                    label="Added"
                    value={formatCreated(lecturer.createdAt)}
                  />
                </dl>
                <p className="text-sm whitespace-pre-line text-muted-foreground">
                  {lecturer.bio ?? "No biography recorded."}
                </p>
              </section>

              <section className="flex flex-col gap-3">
                <SectionHeading icon={<MapPinIcon />} title="Branches" />
                <div className="flex flex-wrap gap-1.5">
                  {lecturer.branches.length > 0 ? (
                    lecturer.branches.map((branch) => (
                      <Badge
                        key={branch.id}
                        variant="secondary"
                        className="rounded-full"
                      >
                        {branch.name}
                      </Badge>
                    ))
                  ) : (
                    <span className="text-sm text-muted-foreground">
                      No branches
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Only the branches you can see are listed.
                </p>
              </section>

              <section className="flex flex-col gap-3">
                <SectionHeading icon={<BookOpenIcon />} title="Courses" />
                <p className="text-sm">
                  {lecturer.courseCount === 0
                    ? "Not assigned to a course yet."
                    : `Assigned to ${lecturer.courseCount} ${
                        lecturer.courseCount === 1 ? "course" : "courses"
                      } that ${lecturer.courseCount === 1 ? "is" : "are"} not archived.`}
                </p>
                <p className="text-xs text-muted-foreground">
                  The courses and their revenue shares come with the Courses
                  page.
                </p>
              </section>

              <section className="flex flex-col gap-3">
                <SectionHeading icon={<Link2Icon />} title="Portal account" />
                {onEdit ? (
                  <LecturerPortalSection
                    key={lecturer.id}
                    lecturerId={lecturer.id}
                    portalEnabled={lecturer.portalEnabled}
                  />
                ) : (
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                    <ProfileField
                      label="Linked login"
                      value={lecturer.hasAccount ? "Yes" : "None"}
                    />
                    <ProfileField
                      label="Portal access"
                      value={lecturer.portalEnabled ? "Enabled" : "Off"}
                    />
                  </dl>
                )}
                <p className="text-xs text-muted-foreground">
                  Turning the portal off never removes the profile, course
                  history or commissions.
                </p>
              </section>
            </div>

            <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t bg-popover p-4">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              {onEdit ? (
                <Button onClick={() => onEdit(lecturer)}>Edit lecturer</Button>
              ) : null}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function SectionHeading({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-semibold">
      <span className="text-muted-foreground [&>svg]:size-4">{icon}</span>
      {title}
    </h3>
  )
}

function ProfileField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="text-sm">{value}</dd>
    </div>
  )
}
