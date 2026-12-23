export type RunStatus = "draft" | "confirmed" | "discarded"
export type Decision = "move" | "stay" | "skip" | "needs_review"
export type StatusFilter = "all" | RunStatus
export type DecisionFilter = "all" | Decision
export type DecisionCounts = Record<Decision, number>

export type RunRow = {
  id: string
  status: RunStatus
  /** A calendar day, `YYYY-MM-DD`. */
  effectiveDate: string
  performedAt: string
  confirmedAt: string | null
  note: string | null
  performedBy: string
  items: number
  students: number
  counts: DecisionCounts
  /** Counts the saved changes to the draft. Confirming names the one that was on screen. */
  revision: number
}

export type ClassRef = { courseId: string; name: string; batchLabel: string | null; branch: string }

export type ReviewItem = {
  id: string
  studentId: string
  studentNo: string
  studentName: string
  decision: Decision
  note: string | null
  gradeFrom: string | null
  gradeTo: string | null
  from: ClassRef | null
  to: ClassRef | null
}

export type RunReview = { run: RunRow; items: ReviewItem[]; total: number }

export type TargetClass = { courseId: string; name: string; batchLabel: string | null; branch: string; seatsLeft: number | null }

export type RunsParams = { status: StatusFilter; page: number }
export type ReviewParams = { runId: string; search: string; decision: DecisionFilter; page: number }

/** What a blocked confirm returns (409): the items the server flagged, with the reason. */
export type FlaggedItem = { itemId: string; studentId: string; reason: string; message: string }
export type ConfirmResult =
  | { status: "confirmed"; runId: string; studentsAdvanced: number; moved: number; stayed: number; skipped: number }
  | { status: "blocked"; runId: string; flagged: FlaggedItem[]; revision: number; changed: boolean }
