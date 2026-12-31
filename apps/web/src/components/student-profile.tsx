"use client"

import { LoadState } from "@/components/billing/billing-screen"
import { Details, OfficeNote } from "@/components/school/details"
import { PortalPageHeader } from "@/components/portal-page-header"
import { dayText } from "@/lib/billing"
import { labelled, type StudentRecord } from "@/lib/profile"
import { useLoad } from "@/lib/use-load"

export function StudentProfile() {
  const { data, error, reload } = useLoad<StudentRecord>("/student/profile")
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader title="My Profile" description="The record the institute holds about you." />
      {data ? <Record data={data} /> : <LoadState error={error} onRetry={reload} />}
    </main>
  )
}

function Record({ data }: { data: StudentRecord }) {
  return (
    <>
      <Details
        rows={[
          ["Name", data.fullName],
          ["Student number", data.studentNo],
          ["Status", labelled(data.status)],
          ["Date of birth", dayText(data.dateOfBirth)],
          ["Gender", labelled(data.gender)],
          ["School", data.schoolName],
          ["NIC", data.nic],
          ["Email", data.email],
          ["Phone", data.phone],
          ["Branches", data.branches.map((b) => (b.isPrimary && data.branches.length > 1 ? `${b.name} (main)` : b.name)).join(", ")],
        ]}
      />
      <section aria-labelledby="grades" className="flex flex-col gap-2">
        <h2 id="grades" className="text-lg font-semibold">Grades</h2>
        {data.grades.length === 0 ? (
          <p className="text-sm text-muted-foreground">No grade is recorded.</p>
        ) : (
          <Details rows={data.grades.map((g) => [g.grade, g.to ? `${dayText(g.from)} to ${dayText(g.to)}` : `From ${dayText(g.from)}`])} />
        )}
      </section>
      <section aria-labelledby="guardians" className="flex flex-col gap-2">
        <h2 id="guardians" className="text-lg font-semibold">Parents and guardians</h2>
        {data.guardians.length === 0 ? (
          <p className="text-sm text-muted-foreground">No guardian is linked.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {data.guardians.map((g, i) => (
              <li key={i} className="flex flex-col gap-0.5 px-4 py-3 text-sm">
                <span className="font-medium break-words">{g.fullName}</span>
                <span className="text-muted-foreground">{[labelled(g.relationship), g.phone, g.isPrimary ? "Primary contact" : null].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <OfficeNote />
    </>
  )
}
