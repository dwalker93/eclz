import type {
  CourseKind,
  CourseStatus,
  FeeBillingType,
} from "@/lib/courses-data"

/** One enrolment of `GET /admin/enrollments`, limited to the courses of the branches the signed-in staff member may see. Dates are YYYY-MM-DD. */
export type EnrollmentRow = {
  id: string
  student: { id: string; studentNo: string; fullName: string }
  course: {
    id: string
    name: string
    kind: CourseKind
    status: CourseStatus
    branch: { id: string; name: string }
  }
  intake: { id: string; name: string } | null
  feeStructure: { id: string; name: string; billingType: FeeBillingType } | null
  /** Set when the student stays billed at an earlier grade after promotion. */
  billingGrade: { id: string; name: string } | null
  preferredMode: "physical" | "online" | null
  status: "active" | "dropped" | "completed" | "transferred" | string
  endReason: "dropped" | "promoted" | "course_ended" | "transferred" | null
  accessStatus: "active" | "restricted" | string
  enrolledOn: string
  accessStartsOn: string
  /** Exclusive: the first day without access. Null means ongoing or lifetime. */
  accessEndsOn: string | null
}

/** What `POST /admin/enrollments` takes. Fields left out use the server's defaults (the default fee option, seven days for a package invoice). */
export type EnrollInput = {
  studentId: string
  courseId: string
  intakeId?: string
  feeStructureId?: string
  installmentOptionId?: string
  preferredMode?: "physical" | "online"
  dueAfterDays?: number
  /** C6: enrol a student whose grade the course does not serve. */
  gradeOverride?: { reason: string }
}

/** What the enrol call answers: the enrolment and, for a one-time package, the invoice made with it. */
export type EnrollResult = {
  enrollment: { id: string }
  invoiceId: string | null
}
