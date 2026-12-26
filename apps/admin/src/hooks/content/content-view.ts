import type {
  ContentAccess,
  ContentCourse,
  ContentFilters,
  ContentKind,
  ContentPlacement,
  ContentStatus,
} from "./types"

export const CONTENT_PAGE_SIZE = 20
export const CONTENT_SEARCH_MAX = 100

export const kindLabels: Record<ContentKind, string> = {
  recording: "Recording",
  file: "File",
  physical_book: "Physical book",
}
export const accessLabels: Record<ContentAccess, string> = {
  course: "Course content",
  free_registered: "Free (registered)",
  paid: "Paid",
}
export const statusLabels: Record<ContentStatus, string> = {
  draft: "Draft",
  published: "Published",
  archived: "Archived",
}

export const emptyFilters: ContentFilters = {
  search: "",
  kind: "all",
  accessType: "all",
  status: "all",
  lecturerId: "all",
  branchId: "all",
  page: 0,
}

export function contentListQuery(f: ContentFilters) {
  const p = new URLSearchParams()
  const search = f.search.trim()
  if (search) p.set("q", search)
  for (const key of ["kind", "accessType", "status", "lecturerId", "branchId"] as const)
    if (f[key] !== "all") p.set(key, f[key])
  p.set("limit", String(CONTENT_PAGE_SIZE))
  p.set("offset", String(f.page * CONTENT_PAGE_SIZE))
  return p.toString()
}

export const isFiltered = (f: ContentFilters) =>
  f.search.trim() !== "" ||
  [f.kind, f.accessType, f.status, f.lecturerId, f.branchId].some((v) => v !== "all")

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / CONTENT_PAGE_SIZE))

export function shownRange(page: number, shown: number, total: number) {
  if (total === 0 || shown === 0) return null
  const from = page * CONTENT_PAGE_SIZE + 1
  return { from, to: from + shown - 1, total }
}

/** The one move a status allows: a draft or archived item is published, a published one archived. */
export const statusMove = (status: ContentStatus) =>
  status === "published"
    ? ({ to: "archived", label: "Archive" } as const)
    : ({ to: "published", label: status === "draft" ? "Publish" : "Publish again" } as const)

/** Courses the item is not in yet: each holds an item once. */
export const attachableCourses = (courses: ContentCourse[], placements: ContentPlacement[]) =>
  courses.filter((c) => !placements.some((p) => p.courseId === c.id))

export function fileSizeText(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const FILE_TYPES: Record<string, string> = {
  "application/pdf": "PDF",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint",
  "image/png": "PNG image",
  "image/jpeg": "JPEG image",
  "image/webp": "WebP image",
}
export const fileTypeLabel = (type: string) => FILE_TYPES[type] ?? type
