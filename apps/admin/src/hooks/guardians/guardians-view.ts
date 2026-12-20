import type { GuardianDetail, GuardianRow, GuardiansParams, StudentStatus } from "./types"

export const GUARDIAN_PAGE_SIZE = 20
export const ALL = "all"

export const studentStatusLabels: Record<StudentStatus, string> = { active: "Active", alumni: "Alumni", suspended: "Suspended" }

const applied = <T extends string>(v: T): T | null => (v === ALL ? null : v)

/** The query string of one page of the register; the page is clamped at zero and the search at the server's 100 characters. */
export function guardiansQuery(p: GuardiansParams): URLSearchParams {
  const qs = new URLSearchParams({ limit: String(GUARDIAN_PAGE_SIZE), offset: String(Math.max(0, p.page) * GUARDIAN_PAGE_SIZE) })
  const search = p.search.trim().slice(0, 100)
  if (search) qs.set("q", search)
  const branch = applied(p.branch)
  if (branch) qs.set("branchId", branch)
  const link = applied(p.link)
  if (link) qs.set("link", link)
  const login = applied(p.login)
  if (login) qs.set("login", login)
  return qs
}

export const hasActiveFilters = (p: Pick<GuardiansParams, "search" | "branch" | "link" | "login">) =>
  p.search.trim().length > 0 || [p.branch, p.link, p.login].some((v) => applied(v) !== null)

/** "2 students" or "2 students (1 more in other branches)". */
export function studentsText(row: Pick<GuardianRow, "studentCount" | "hiddenStudents">): string {
  const n = row.studentCount
  const base = n === 0 ? "No students" : n === 1 ? "1 student" : `${n} students`
  return row.hiddenStudents > 0 ? `${base} (+${row.hiddenStudents} elsewhere)` : base
}

/** What the login column says: no login, or a login with the portal on or off. */
export function loginText(row: Pick<GuardianRow, "hasLogin" | "portalEnabled">): string {
  if (!row.hasLogin) return "No login"
  return row.portalEnabled ? "Portal on" : "Portal off"
}

/** `94771110001` as `+94 77 111 0001`; anything else is shown as stored. */
export function formatPhone(phone: string | null): string {
  if (!phone) return "No phone"
  const m = /^94(\d{2})(\d{3})(\d{4})$/.exec(phone)
  return m ? `+94 ${m[1]} ${m[2]} ${m[3]}` : phone
}

/** A password reset needs a login that is not also staff or a lecturer (the server refuses those); the buttons are a hint and the server checks again. */
export const canResetPassword = (login: Pick<GuardianDetail["login"], "hasLogin" | "sharedWithStaff">) => login.hasLogin && !login.sharedWithStaff

/** Why Reset password is off, or null when it is on. */
export function resetBlockedReason(login: Pick<GuardianDetail["login"], "hasLogin" | "sharedWithStaff">): string | null {
  if (!login.hasLogin) return "This guardian has no login yet."
  if (login.sharedWithStaff) return "This login is also staff or a lecturer; reset it from Users & Roles."
  return null
}
