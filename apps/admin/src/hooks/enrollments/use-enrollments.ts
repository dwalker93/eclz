import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { enrollmentKeys } from "./keys"
import type { EnrollmentRow } from "./types"

/** `GET /admin/enrollments?studentId=`: the student's enrolments in the branches the signed-in staff member may see, active ones first. */
export function useStudentEnrollments(studentId: string) {
  return useQuery({
    queryKey: enrollmentKeys.ofStudent(studentId),
    queryFn: ({ signal }) =>
      api<{ enrollments: EnrollmentRow[] }>(
        `/admin/enrollments?studentId=${studentId}`,
        { signal }
      ).then((r) => r.enrollments),
  })
}

/** `GET /admin/enrollments?courseId=`: who is enrolled in the course (at most 500), active ones first. */
export function useCourseEnrollments(courseId: string | null) {
  return useQuery({
    queryKey: enrollmentKeys.ofCourse(courseId ?? ""),
    enabled: courseId !== null,
    queryFn: ({ signal }) =>
      api<{ enrollments: EnrollmentRow[] }>(
        `/admin/enrollments?courseId=${courseId}`,
        { signal }
      ).then((r) => r.enrollments),
  })
}
