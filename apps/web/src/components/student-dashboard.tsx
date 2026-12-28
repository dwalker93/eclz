"use client"

import { HomeScreen } from "@/components/school/home-screen"
import { LatestNotices } from "@/components/school/notices"
import { StudentPage } from "@/components/school/portal-page"

export function StudentDashboard() {
  return (
    <StudentPage title="Dashboard" description="Your next class, attendance, courses and balance." below={<LatestNotices who="student" />}>
      {(base) => <HomeScreen base={base} pages="/portal/student" />}
    </StudentPage>
  )
}
