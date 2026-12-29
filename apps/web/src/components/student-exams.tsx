"use client"

import { ExamsScreen } from "@/components/school/exams-screen"
import { StudentPage } from "@/components/school/portal-page"

export function StudentExams() {
  return (
    <StudentPage title="Exams & Results" description="Exams for your courses, and your results once they are released.">
      {(base) => <ExamsScreen base={base} sits />}
    </StudentPage>
  )
}
