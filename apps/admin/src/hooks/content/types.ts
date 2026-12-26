export type ContentKind = "recording" | "file" | "physical_book"
export type ContentAccess = "course" | "free_registered" | "paid"
export type ContentStatus = "draft" | "published" | "archived"

export type Named = { id: string; name: string }

export type ContentRow = {
  id: string
  title: string
  kind: ContentKind
  accessType: ContentAccess
  status: ContentStatus
  price: string | null
  lecturerId: string
  lecturerName: string
  branches: Named[]
}

export type ContentListRow = ContentRow & { courseCount: number }
export type ContentList = { items: ContentListRow[]; total: number }

export type ContentPlacement = {
  courseId: string
  courseName: string
  branchId: string
  sectionId: string | null
  sectionTitle: string | null
  canRemove: boolean
}

export type ContentDetail = ContentRow & {
  description: string | null
  externalUrl: string | null
  fileType: string | null
  fileSize: number | null
  canManage: boolean
  placements: ContentPlacement[]
}

export type ContentCourse = Named & {
  branchId: string
  sections: { id: string; title: string }[]
}

export type ContentOptions = {
  storeOn: boolean
  allBranches: boolean
  branches: Named[]
  lecturers: Named[]
  courses: ContentCourse[]
}

export type ContentFilters = {
  search: string
  kind: ContentKind | "all"
  accessType: ContentAccess | "all"
  status: ContentStatus | "all"
  lecturerId: string
  branchId: string
  page: number
}

export type CreateContentBody = {
  lecturerId: string
  kind: ContentKind
  title: string
  description?: string
  externalUrl?: string
  fileId?: string
  accessType: ContentAccess
  price?: string
  branchIds: string[]
}

export type UpdateContentBody = {
  title?: string
  description?: string | null
  price?: string
  externalUrl?: string
}
