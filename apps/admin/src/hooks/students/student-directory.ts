/**
 * What the student directory shows and asks for, as plain functions so it is tested without a browser: the list request, paging, the created date in the
 * organization's zone, the grade cell, the summary cards and the filter options.
 */
import type { BranchRow } from "@/hooks/branches/types"
import type { CourseRow } from "@/hooks/courses/types"
import type { GradeLevelRow } from "@/hooks/grade-levels/types"
import { isValidTimeZone, todayIn } from "@/hooks/organization/organization-day"
import {
  stageLabel,
  statusFilterOptions,
  type GradeStage,
} from "@/lib/students-data"
import type { StudentListParams, StudentRow, StudentSummary } from "./types"
import { FilterOption } from "@/components/blocks/filter-select"

export const STUDENT_PAGE_SIZE = 20
export const ALL = "all"

const applied = (v: string | undefined) => (v && v !== ALL ? v : null)

/** The query string of `GET /admin/students` for a page: a filter that is "all" or empty is left out. */
export function studentListQuery(p: StudentListParams): URLSearchParams {
  const qs = new URLSearchParams({
    limit: String(STUDENT_PAGE_SIZE),
    offset: String(Math.max(0, p.page) * STUDENT_PAGE_SIZE),
  })
  if (p.search) qs.set("q", p.search)
  for (const key of [
    "status",
    "branchId",
    "gradeLevelId",
    "courseId",
  ] as const) {
    const v = applied(p[key])
    if (v) qs.set(key, v)
  }
  return qs
}

export const hasActiveFilters = (
  p: Pick<
    StudentListParams,
    "search" | "status" | "branchId" | "gradeLevelId" | "courseId"
  >
) =>
  p.search.length > 0 ||
  [p.status, p.branchId, p.gradeLevelId, p.courseId].some(
    (v) => applied(v) !== null
  )

export const pageCount = (total: number) =>
  Math.max(1, Math.ceil(total / STUDENT_PAGE_SIZE))

/** The page to show when the one asked for is past the last (a filter narrowed the list, or students were removed): the last page. 0-based. */
export const clampPage = (page: number, total: number) =>
  Math.min(Math.max(0, page), pageCount(total) - 1)

/** "Showing 21–40 of 53": the first and last row of a page, 1-based; null when there are no rows. */
export function shownRange(page: number, shown: number, total: number) {
  if (total === 0 || shown === 0) return null
  const from = page * STUDENT_PAGE_SIZE + 1
  return { from, to: from + shown - 1, total }
}

/** The day a student was registered, in the organization's zone (an instant near midnight can fall on either side of it). Null until the zone is known. */
export function createdOn(
  createdAt: string,
  timeZone: string | null | undefined
): string | null {
  if (!timeZone || !isValidTimeZone(timeZone)) return null
  const at = new Date(createdAt)
  return Number.isNaN(at.getTime()) ? null : todayIn(timeZone, at)
}

/** The grade column: the grade and its stage, or why there is none. */
export function gradeCell(
  row: Pick<StudentRow, "gradeName" | "gradeStage" | "status">
): { primary: string; secondary: string } {
  if (row.gradeName)
    return {
      primary: row.gradeName,
      secondary: row.gradeStage ? stageLabel(row.gradeStage as GradeStage) : "",
    }
  return {
    primary: "No grade",
    secondary: row.status === "alumni" ? "Alumni" : "Not set for today",
  }
}

export type SummaryCard = {
  key: "active" | "newThisMonth" | "belowGuardianAge" | "portalLinked"
  label: string
  hint: string
  /** Null until the counts are known. */
  value: number | null
}

/** The four cards over the whole directory. The guardian card is named after the organization's own limit. */
export function summaryCards(s: StudentSummary | undefined): SummaryCard[] {
  const limit = s?.guardianRequiredBelowAge
  return [
    {
      key: "active",
      label: "Active students",
      hint: s
        ? `${s.total} student ${s.total === 1 ? "profile" : "profiles"}`
        : "Student profiles",
      value: s?.active ?? null,
    },
    {
      key: "newThisMonth",
      label: "New this month",
      hint: "Registered this month",
      value: s?.newThisMonth ?? null,
    },
    {
      key: "belowGuardianAge",
      label: limit === undefined ? "Below guardian age" : `Under ${limit}`,
      hint:
        limit === undefined
          ? "Guardian required below the age limit"
          : `Guardian required below age ${limit}`,
      value: s?.belowGuardianAge ?? null,
    },
    {
      key: "portalLinked",
      label: "Portal linked",
      hint: "Students with a login",
      value: s?.portalLinked ?? null,
    },
  ]
}

export const statusOptions: FilterOption[] = statusFilterOptions

export const branchOptions = (
  branches: Pick<BranchRow, "id" | "name">[] | undefined
): FilterOption[] => [
  { value: ALL, label: "All branches" },
  ...(branches ?? []).map((b) => ({ value: b.id, label: b.name })),
]

export const gradeOptions = (
  grades: Pick<GradeLevelRow, "id" | "name">[] | undefined
): FilterOption[] => [
  { value: ALL, label: "All grades" },
  { value: "none", label: "No grade" },
  ...(grades ?? []).map((g) => ({ value: g.id, label: g.name })),
]

export const courseOptions = (
  courses:
    | (Pick<CourseRow, "id" | "name"> & { branch: { name: string } })[]
    | undefined
): FilterOption[] => [
  { value: ALL, label: "All courses" },
  ...(courses ?? []).map((c) => ({
    value: c.id,
    label: `${c.name} · ${c.branch.name}`,
  })),
]

/**
 * The filter lists (branches, grades, courses) load on their own queries. A list that failed is named here so the page can say so and offer a retry.
 * Data an earlier load already brought stays in use: only a query in the error state counts, whether or not it still holds data.
 */
export function failedOptionLists(queries: {
  branches: { isError: boolean }
  grades: { isError: boolean }
  courses: { isError: boolean }
}): string[] {
  const failed: string[] = []
  if (queries.branches.isError) failed.push("branches")
  if (queries.grades.isError) failed.push("grades")
  if (queries.courses.isError) failed.push("courses")
  return failed
}

/** "branches", "branches and grades", "branches, grades and courses". */
export function optionFailureMessage(failed: string[]): string | null {
  if (failed.length === 0) return null
  const list =
    failed.length === 1
      ? failed[0]
      : `${failed.slice(0, -1).join(", ")} and ${failed[failed.length - 1]}`
  return `Could not load the ${list} for the filters.`
}
