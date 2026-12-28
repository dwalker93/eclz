"use client"

import { CoursesScreen } from "@/components/school/courses-screen"
import { StudentPage } from "@/components/school/portal-page"

export function StudentCourses() {
  return (
    <StudentPage title="My Courses" description="The courses you are enrolled in, with teachers and weekly times.">
      {(base) => <CoursesScreen base={base} />}
    </StudentPage>
  )
}
