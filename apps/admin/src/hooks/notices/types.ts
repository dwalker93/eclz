export type NoticeState = "published" | "scheduled" | "expired"
export type AudienceType = "all" | "role" | "course" | "grade" | "student"

export type NoticeTarget = { type: AudienceType; id: string | null; label: string }

export type NoticeRow = {
  id: string
  title: string
  body: string
  branchId: string | null
  branchName: string | null
  authorName: string
  publishedAt: string
  expiresAt: string | null
  state: NoticeState
  targets: NoticeTarget[]
}

export type NoticeBoard = { notices: NoticeRow[]; total: number; counts: Record<NoticeState, number> }

export type Named = { id: string; name: string }

export type NoticeChoices = {
  timezone: string
  /** The caller may write notices that belong to every branch. */
  allBranches: boolean
  branches: (Named & { isActive: boolean })[]
  courses: (Named & { branchId: string })[]
  grades: Named[]
  roles: Named[]
}

export type StudentChoice = Named & { studentNo: string }

export type NoticeParams = { search: string; state: string; branch: string; audience: string; page: number }

export type CreateNoticeInput = {
  branchId: string | null
  title: string
  body: string
  publishAt?: string
  expiresAt?: string | null
  targets: ({ type: "all" } | { type: Exclude<AudienceType, "all">; id: string })[]
}

export type UpdateNoticeInput = { title?: string; body?: string; expiresAt?: string | null }
