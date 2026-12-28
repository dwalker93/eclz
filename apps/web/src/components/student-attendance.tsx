"use client"

import { AttendanceScreen } from "@/components/school/attendance-screen"
import { StudentPage } from "@/components/school/portal-page"

export function StudentAttendance() {
  return (
    <StudentPage title="Attendance" description="How you have attended your classes.">
      {(base) => <AttendanceScreen base={base} />}
    </StudentPage>
  )
}
