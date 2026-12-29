"use client"

import { LecturerPage } from "@/components/school/portal-page"
import { TimetableScreen } from "@/components/school/timetable-screen"

export function LecturerTimetable() {
  return (
    <LecturerPage title="Timetable & Sessions" description="Your classes, a week at a time. The office sets the weekly times.">
      <TimetableScreen base="/lecturer/teaching" />
    </LecturerPage>
  )
}
