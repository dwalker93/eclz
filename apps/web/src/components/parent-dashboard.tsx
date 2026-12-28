"use client"

import { HomeScreen } from "@/components/school/home-screen"
import { LatestNotices } from "@/components/school/notices"
import { ParentPage } from "@/components/school/portal-page"

export function ParentDashboard() {
  return (
    <ParentPage title="Dashboard" description="Each child’s next class, attendance, courses and balance." below={<LatestNotices who="parent" />}>
      {(base) => <HomeScreen base={base} pages="/portal/parent" />}
    </ParentPage>
  )
}
