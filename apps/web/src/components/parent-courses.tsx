"use client"

import { CoursesScreen } from "@/components/school/courses-screen"
import { ParentPage } from "@/components/school/portal-page"

export function ParentCourses() {
  return (
    <ParentPage title="Courses" description="Your child’s courses, with teachers and weekly times.">
      {(base) => <CoursesScreen base={base} />}
    </ParentPage>
  )
}
