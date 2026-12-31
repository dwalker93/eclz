"use client"

import Link from "next/link"

import { Card, CardContent } from "@workspace/ui/components/card"

import { LoadState } from "@/components/billing/billing-screen"
import { LecturerPage } from "@/components/school/portal-page"
import { ClassLine, Empty } from "@/components/school/shared"
import { longDay } from "@/lib/school"
import type { TeachingDashboard } from "@/lib/teaching"
import { useLoad } from "@/lib/use-load"

export function LecturerDashboard() {
  return (
    <LecturerPage title="Lecturer Dashboard" description="Your classes today and what is next.">
      <Dashboard />
    </LecturerPage>
  )
}

function Dashboard() {
  const { data, error, reload } = useLoad<TeachingDashboard>("/lecturer/teaching/dashboard")
  if (!data) return <LoadState error={error} onRetry={reload} />
  const next = data.nextClass

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        {data.fullName} · {longDay(data.today)}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Figure label="Active courses" value={data.activeCourses} href="/portal/lecturer/courses" />
        <Figure label="Students in your courses" value={data.students} href="/portal/lecturer/courses" />
      </div>
      <section className="rounded-lg border">
        <h2 className="border-b px-4 py-2 text-sm font-semibold">Today</h2>
        {data.classesToday.length === 0 ? (
          <div className="p-4">
            <Empty text="No classes added for today." />
          </div>
        ) : (
          <ul className="divide-y">
            {data.classesToday.map((c) => (
              <ClassLine key={c.id} row={c} />
            ))}
          </ul>
        )}
      </section>
      {next && next.date !== data.today ? (
        <section className="rounded-lg border">
          <h2 className="border-b px-4 py-2 text-sm font-semibold">Next class · {longDay(next.date)}</h2>
          <ul>
            <ClassLine row={next} />
          </ul>
        </section>
      ) : null}
      <div className="flex flex-wrap gap-4 text-sm font-medium">
        <Link href="/portal/lecturer/attendance" className="underline underline-offset-4">
          Take attendance
        </Link>
        <Link href="/portal/lecturer/timetable" className="underline underline-offset-4">
          See the week
        </Link>
      </div>
    </div>
  )
}

function Figure({ label, value, href }: { label: string; value: number; href: string }) {
  return (
    <Card>
      <CardContent>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold tabular-nums">
          <Link href={href} className="hover:underline">
            {value}
          </Link>
        </p>
      </CardContent>
    </Card>
  )
}
