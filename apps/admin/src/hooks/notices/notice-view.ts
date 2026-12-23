import type { AudienceType, NoticeParams, NoticeState, NoticeTarget } from "./types"

export const ALL = "all"
/** The branch filter's value for notices that belong to no branch; the form uses it for "All branches" too. */
export const GLOBAL = "global"
/** The audience filter's "no filter": `all` is a kind of target. */
export const ANY = "any"
export const NOTICE_PAGE_SIZE = 8

export const emptyFilters = { search: "", state: ALL, branch: ALL, audience: ANY }

export const stateLabels: Record<NoticeState, string> = { published: "Published", scheduled: "Scheduled", expired: "Expired" }

export const stateOptions = [{ value: ALL, label: "All states" }, ...(Object.keys(stateLabels) as NoticeState[]).map((v) => ({ value: v, label: stateLabels[v] }))]

export const audienceTypeLabels: Record<AudienceType, string> = { all: "Everyone", role: "Staff role", course: "Class", grade: "Grade", student: "Student" }

export const audienceOptions = [{ value: ANY, label: "Any audience" }, ...(Object.keys(audienceTypeLabels) as AudienceType[]).map((v) => ({ value: v, label: audienceTypeLabels[v] }))]

export function listQuery(p: NoticeParams): string {
  const q = new URLSearchParams()
  if (p.search.trim()) q.set("search", p.search.trim())
  if (p.state !== ALL) q.set("state", p.state)
  if (p.branch !== ALL) q.set("branch", p.branch)
  if (p.audience !== ANY) q.set("audience", p.audience)
  q.set("limit", String(NOTICE_PAGE_SIZE))
  q.set("offset", String(p.page * NOTICE_PAGE_SIZE))
  return q.toString()
}

export const hasFilters = (f: typeof emptyFilters) => (Object.keys(emptyFilters) as (keyof typeof emptyFilters)[]).some((k) => f[k] !== emptyFilters[k])

export const branchLabel = (n: { branchId: string | null; branchName: string | null }) => (n.branchId === null ? "All branches" : (n.branchName ?? "Branch"))

/** "Everyone", one name, or the first name and how many more. */
export function audienceSummary(targets: Pick<NoticeTarget, "label">[]) {
  const [first, ...rest] = targets
  if (!first) return "No audience"
  return rest.length === 0 ? first.label : `${first.label} +${rest.length} more`
}

/** Who a kind of target reaches, as the server decides it. */
export const audienceHints: Record<AudienceType, string> = {
  all: "Students and their parents. Staff are not included.",
  role: "Staff who hold this role.",
  course: "Students in this class and their parents.",
  grade: "Students in this grade and their parents.",
  student: "This student and their parents.",
}
