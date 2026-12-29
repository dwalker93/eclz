"use client"

import Link from "next/link"

import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"

import { LoadState } from "@/components/billing/billing-screen"
import { rememberChild } from "@/components/billing/child-picker"
import { PortalPageHeader } from "@/components/portal-page-header"
import { Empty } from "@/components/school/shared"
import { money } from "@/lib/billing"
import type { Home } from "@/lib/school"
import { useLoad } from "@/lib/use-load"

type Child = { id: string; studentNo: string; fullName: string }

export function ParentChildren() {
  const { data, error, reload } = useLoad<{ children: Child[] }>("/parent/children")

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader title="My Children" description="The students linked to your account. Contact the office if one is missing." />
      {!data ? (
        <LoadState error={error} onRetry={reload} />
      ) : data.children.length === 0 ? (
        <Empty text="No children are linked to your account. Please contact the office." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {data.children.map((c) => (
            <ChildCard key={c.id} child={c} />
          ))}
        </div>
      )}
    </main>
  )
}

function ChildCard({ child }: { child: Child }) {
  const { data, error, reload } = useLoad<Home>(`/parent/children/${child.id}/home`)
  return (
    <Card>
      <CardHeader>
        <CardTitle>{child.fullName}</CardTitle>
        <p className="text-sm text-muted-foreground">{[child.studentNo, data?.student.grade, data?.student.branches.join(", ")].filter(Boolean).join(" · ")}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {!data ? (
          <LoadState error={error} onRetry={reload} />
        ) : (
          <dl className="grid grid-cols-3 gap-2">
            <Fact label="Attendance" value={data.attendance.rate === null ? "—" : `${data.attendance.rate}%`} />
            <Fact label="Courses" value={String(data.activeCourses)} />
            <Fact label="Due" value={money(data.outstanding)} />
          </dl>
        )}
        <nav aria-label={`Pages about ${child.fullName}`} className="flex flex-wrap gap-3">
          {(
            [
              ["Overview", "/portal/parent"],
              ["Timetable", "/portal/parent/timetable"],
              ["Attendance", "/portal/parent/attendance"],
              ["Courses", "/portal/parent/courses"],
              ["Exams", "/portal/parent/exams"],
              ["Payments", "/portal/parent/billing"],
            ] as const
          ).map(([label, href]) => (
            <Link key={href} href={`${href}?child=${child.id}`} onClick={() => rememberChild(child.id)} className="font-medium underline underline-offset-4">
              {label}
            </Link>
          ))}
        </nav>
      </CardContent>
    </Card>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  )
}
