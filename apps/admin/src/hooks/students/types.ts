import type { GradeStage, StudentStatus } from "@/lib/students-data"

/** One row of `GET /admin/students`: what the directory table shows. */
export type StudentRow = {
  id: string
  studentNo: string
  fullName: string
  status: StudentStatus
  dateOfBirth: string | null
  contactPhone: string | null
  contactEmail: string | null
  /** An instant (ISO timestamp); shown as a date in the organization's time zone. */
  createdAt: string
  /** The student has a login. */
  portalLinked: boolean
  /** The grade open on the organization's day, with its stage; null when the student has none today. */
  gradeName: string | null
  gradeStage: GradeStage | null
  /** The branch marked primary. */
  primaryBranch: string | null
  /** Active enrolments in the branches the signed-in staff member may see. */
  activeEnrolments: number
}

/** `GET /admin/students`: one page, and how many students match in all. */
export type StudentList = { students: StudentRow[]; total: number }

/** `GET /admin/students/summary`: counts over every student the staff member may see, not narrowed by the directory's filters. */
export type StudentSummary = {
  total: number
  active: number
  newThisMonth: number
  belowGuardianAge: number
  portalLinked: number
  guardianRequiredBelowAge: number
}

/** `GET /admin/students/:id`: the student, parents, branches, grade history and login. Enrolments are read separately (`hooks/enrollments`). */
export type StudentDetail = {
  student: {
    id: string
    studentNo: string
    fullName: string
    status: StudentStatus
    dateOfBirth: string | null
    userId: string | null
    gender: string | null
    schoolName: string | null
    nic: string | null
    contactEmail: string | null
    contactPhone: string | null
    /** An instant (ISO timestamp). */
    createdAt: string
  }
  guardians: {
    id: string
    fullName: string
    phone: string | null
    address: string | null
    relationship: string | null
    isPrimary: boolean
    portalEnabled: boolean
  }[]
  branches: {
    branchId: string
    name: string
    isPrimary: boolean
    joinedOn: string
  }[]
  /** Oldest first: the row with no end date is the current grade. */
  levels: {
    id: string
    gradeLevelId: string
    gradeName: string
    fromDate: string
    toDate: string | null
    reason: "admission" | "promotion" | "correction"
  }[]
  login: {
    email: string | null
    username: string | null
    status: string
  } | null
}

/** One page of the directory. A filter left out, or "all", is not applied. `gradeLevelId` may be "none": students with no grade today. */
export type StudentListParams = {
  search: string
  page: number
  status?: string
  branchId?: string
  gradeLevelId?: string
  courseId?: string
}

export type GuardianRegistration = {
  fullName: string
  phone: string
  address: string
  relationship?: string
  isPrimary?: boolean
}

/** What `POST /admin/students` takes. Blank optional fields are left out. */
export type RegisterStudentInput = {
  branchId: string
  fullName: string
  dateOfBirth: string
  gradeLevelId?: string
  gender?: string
  schoolName?: string
  nic?: string
  contactEmail?: string
  contactPhone?: string
  login?: { email?: string; username?: string }
  guardians?: GuardianRegistration[]
}

/** What `PATCH /admin/students/:id` takes: only changed fields; a cleared optional field is null. */
export type StudentEdit = {
  fullName?: string
  dateOfBirth?: string
  gender?: string | null
  schoolName?: string | null
  nic?: string | null
  contactEmail?: string | null
  contactPhone?: string | null
  status?: StudentStatus
}

/** What `POST /admin/students/:id/guardians` takes. */
export type GuardianLinkInput = {
  fullName: string
  phone: string
  address: string | null
  relationship: string | null
  isPrimary?: boolean
}
