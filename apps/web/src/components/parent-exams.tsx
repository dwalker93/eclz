"use client"

import { ExamsScreen } from "@/components/school/exams-screen"
import { ParentPage } from "@/components/school/portal-page"

export function ParentExams() {
  return (
    <ParentPage title="Exams & Results" description="Your child’s exam dates, and results once they are released.">
      {(base) => <ExamsScreen base={base} />}
    </ParentPage>
  )
}
