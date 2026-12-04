import type { StudentStatus } from "@/lib/students-data"

/** One row of `GET /admin/students`. */
export type StudentRow = { id: string; studentNo: string; fullName: string; status: StudentStatus; dateOfBirth: string | null }

/** `GET /admin/students/:id`. */
export type StudentDetail = {
  student: { id: string; studentNo: string; fullName: string; status: StudentStatus; dateOfBirth: string | null; userId: string | null }
  guardians: { id: string; fullName: string; phone: string | null; relationship: string | null; isPrimary: boolean }[]
  login: { email: string | null; username: string | null; status: string } | null
}

export type StudentListParams = { search: string; page: number }
