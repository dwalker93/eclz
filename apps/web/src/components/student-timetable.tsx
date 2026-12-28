"use client"

import { TimetableScreen } from "@/components/school/timetable-screen"
import { StudentPage } from "@/components/school/portal-page"

export function StudentTimetable() {
  return (
    <StudentPage title="Timetable" description="Your classes, a week at a time.">
      {(base) => <TimetableScreen base={base} />}
    </StudentPage>
  )
}
