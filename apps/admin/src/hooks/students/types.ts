import type { StudentStatus } from "@/lib/students-data"

/** One row of `GET /admin/students`. */
export type StudentRow = {
  id: string
  studentNo: string
  fullName: string
  status: StudentStatus
  dateOfBirth: string | null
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

export type StudentListParams = { search: string; page: number }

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
