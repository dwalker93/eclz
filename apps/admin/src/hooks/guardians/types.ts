/** Shapes of the guardian reads (`GET /admin/guardians`, `GET /admin/guardians/:id`). Dates arrive as ISO strings. */
export type StudentStatus = "active" | "alumni" | "suspended"
export type LinkFilter = "all" | "linked" | "unlinked"
export type LoginFilter = "all" | "with" | "without"

export type GuardiansParams = {
  search: string
  /** `"all"` or a branch id. */
  branch: string
  link: LinkFilter
  login: LoginFilter
  /** Zero-based. */
  page: number
}

export type GuardianRow = {
  id: string
  fullName: string
  phone: string | null
  portalEnabled: boolean
  hasLogin: boolean
  lastLoginAt: string | null
  /** Children the viewer may see, and how many more are in branches they cannot see. */
  studentCount: number
  hiddenStudents: number
  students: { id: string; studentNo: string; fullName: string }[]
}

export type GuardianStudent = {
  id: string
  studentNo: string
  fullName: string
  status: StudentStatus
  relationship: string | null
  isPrimary: boolean
  branches: string[]
}

export type GuardianDetail = {
  guardian: {
    id: string
    fullName: string
    phone: string | null
    address: string | null
    nic: string | null
    email: string | null
    portalEnabled: boolean
    createdAt: string
  }
  login: {
    hasLogin: boolean
    username: string | null
    status: "active" | "disabled" | null
    lastLoginAt: string | null
    /** The same login is also staff or a lecturer, so a password reset is refused. */
    sharedWithStaff: boolean
  }
  students: GuardianStudent[]
  hiddenStudents: number
}

export type GuardianChange = { fullName?: string; address?: string | null; nic?: string | null; email?: string | null }
