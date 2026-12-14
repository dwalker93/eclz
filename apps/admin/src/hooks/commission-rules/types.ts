export type CommissionCalcType = "percent" | "fixed_per_student_month"
/** Most specific first: a course, a subject within a grade, a subject, or the lecturer's default for everything they teach. */
export type CommissionScopeKind = "course" | "subject_grade" | "subject" | "default"
export type CommissionRuleStatus = "active" | "scheduled" | "ended"
/** The screen's tabs: a standing, or every rule. */
export type CommissionRuleTab = CommissionRuleStatus | "all"

/** One row of `GET /admin/commission-rules`. Dates are YYYY-MM-DD; `effectiveTo` is exclusive (the first day it no longer applies) and null when open-ended. */
export type CommissionRuleRow = {
  id: string
  lecturerId: string
  lecturerName: string
  courseId: string | null
  courseName: string | null
  subjectId: string | null
  subjectName: string | null
  gradeLevelId: string | null
  gradeLevelName: string | null
  calcType: CommissionCalcType
  /** Decimal text such as "20.00": a percentage (0 to 100) or an amount in LKR per student per month. What the institute keeps. */
  commissionRate: string
  effectiveFrom: string
  effectiveTo: string | null
  /** An instant (ISO timestamp). */
  createdAt: string
  /** Worked out by the server on the organization's day. */
  status: CommissionRuleStatus
}

/** `GET /admin/commission-rules`: one page, and how many rules match in all. */
export type CommissionRuleList = { rules: CommissionRuleRow[]; total: number }

/** `GET /admin/commission-rules/summary`: counts over every rule, not narrowed by the screen's filters. */
export type CommissionRuleSummary = {
  total: number
  active: number
  scheduled: number
  ended: number
  percent: number
  fixed: number
  /** Lecturers on a class that is not archived who have no rule active today: they accrue nothing. */
  lecturersWithoutRule: number
  /** Whether the commissions module is switched on. Reading works either way; adding, ending and deleting need it. */
  enabled: boolean
}

export type CommissionRuleListParams = {
  /** 0-based. */
  page: number
  search: string
  tab: CommissionRuleTab
  /** "all" or a lecturer id. */
  lecturerId: string
  /** "all" or a scope kind. */
  scope: string
  /** "all" or a calculation type. */
  calcType: string
}

/** What `POST /admin/commission-rules` takes. An empty scope is the lecturer's default. */
export type CreateCommissionRuleInput = {
  lecturerId: string
  scope: { courseId: string } | { subjectId: string; gradeLevelId?: string } | Record<string, never>
  calcType: CommissionCalcType
  rate: string
  effectiveFrom: string
  effectiveTo: string | null
}

/** `POST /admin/commission-rules`: the rule as stored, and warnings the person should read (a fixed amount above the lowest current fee). */
export type CreateCommissionRuleResult = { rule: { id: string }; warnings: string[] }
