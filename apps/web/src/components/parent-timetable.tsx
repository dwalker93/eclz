"use client"

import { TimetableScreen } from "@/components/school/timetable-screen"
import { ParentPage } from "@/components/school/portal-page"

export function ParentTimetable() {
  return (
    <ParentPage title="Timetable" description="Your child’s classes, a week at a time.">
      {(base) => <TimetableScreen base={base} />}
    </ParentPage>
  )
}
