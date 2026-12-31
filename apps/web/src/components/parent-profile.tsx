"use client"

import { LoadState } from "@/components/billing/billing-screen"
import { Details, OfficeNote } from "@/components/school/details"
import { PortalPageHeader } from "@/components/portal-page-header"
import { labelled, type GuardianRecord } from "@/lib/profile"
import { useLoad } from "@/lib/use-load"

export function ParentProfile() {
  const { data, error, reload } = useLoad<GuardianRecord>("/parent/profile")
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader title="My Profile" description="The record the institute holds about you." />
      {data ? <Record data={data} /> : <LoadState error={error} onRetry={reload} />}
    </main>
  )
}

function Record({ data }: { data: GuardianRecord }) {
  return (
    <>
      <Details
        rows={[
          ["Name", data.fullName],
          ["NIC", data.nic],
          ["Phone", data.phone],
          ["Email", data.email],
          ["Address", data.address],
        ]}
      />
      <section aria-labelledby="children" className="flex flex-col gap-2">
        <h2 id="children" className="text-lg font-semibold">My children</h2>
        {data.children.length === 0 ? (
          <p className="text-sm text-muted-foreground">No student is linked to you.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {data.children.map((c) => (
              <li key={c.studentNo} className="flex flex-col gap-0.5 px-4 py-3 text-sm">
                <span className="font-medium break-words">{c.fullName}</span>
                <span className="text-muted-foreground">{[c.studentNo, labelled(c.relationship)].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <OfficeNote />
    </>
  )
}
