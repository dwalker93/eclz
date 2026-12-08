/** Every query key of the enrolments feature, from one root. */
export const enrollmentKeys = {
  all: ["enrollments"] as const,
  ofStudent: (studentId: string) =>
    [...enrollmentKeys.all, "student", studentId] as const,
  ofCourse: (courseId: string) =>
    [...enrollmentKeys.all, "course", courseId] as const,
}
