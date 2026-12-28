"use client"

import { AttendanceScreen } from "@/components/school/attendance-screen"
import { ParentPage } from "@/components/school/portal-page"

export function ParentAttendance() {
  return (
    <ParentPage title="Attendance" description="How your child has attended classes.">
      {(base) => <AttendanceScreen base={base} />}
    </ParentPage>
  )
}
