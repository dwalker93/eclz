"use client"

import Link from "next/link"

import { Card, CardContent } from "@workspace/ui/components/card"

import { LoadState } from "@/components/billing/billing-screen"
import { ClassLine, Empty } from "@/components/school/shared"
import { money } from "@/lib/billing"
import { longDay, type Home } from "@/lib/school"
import { useLoad } from "@/lib/use-load"

function Stat({ label, value, note, href }: { label: string; value: string; note: string; href: string }) {
  return (
    <Link href={href} className="rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <Card className="h-full transition-colors hover:bg-muted/40">
        <CardContent>
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="text-2xl font-semibold tabular-nums">{value}</p>
          <p className="text-xs text-muted-foreground">{note}</p>
        </CardContent>
      </Card>
    </Link>
  )
}

/** The front page of a student's records. `base` reads them and `pages` is where the portal's own pages are. */
export function HomeScreen({ base, pages }: { base: string; pages: string }) {
  const { data, error, reload } = useLoad<Home>(`${base}/home`)
  if (!data) return <LoadState error={error} onRetry={reload} />
  const { student, attendance, nextClass } = data

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        {[student.fullName, student.studentNo, student.grade, student.branches.join(", ")].filter(Boolean).join(" · ")}
      </p>
      <section aria-labelledby="next-class" className="flex flex-col gap-3">
        <h2 id="next-class" className="text-lg font-semibold">
          Next class
        </h2>
        {nextClass ? (
          <div className="rounded-lg border">
            <p className="border-b px-4 py-2 text-sm text-muted-foreground">{nextClass.date === data.today ? "Today" : longDay(nextClass.date)}</p>
            <ul>
              <ClassLine row={nextClass} />
            </ul>
          </div>
        ) : (
          <Empty text="No class is scheduled yet. The timetable shows the usual weekly times." />
        )}
      </section>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          label="Attendance"
          value={attendance.rate === null ? "—" : `${attendance.rate}%`}
          note={attendance.rate === null ? "Nothing marked yet" : `${attendance.present + attendance.late} of ${attendance.present + attendance.late + attendance.absent} classes`}
          href={`${pages}/attendance`}
        />
        <Stat label="Current courses" value={String(data.activeCourses)} note="See courses and times" href={`${pages}/courses`} />
        <Stat label="Balance due" value={money(data.outstanding)} note="See invoices and payments" href={`${pages}/billing`} />
      </div>
    </div>
  )
}
