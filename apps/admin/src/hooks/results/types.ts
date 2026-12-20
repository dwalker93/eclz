/** The shapes of the results endpoints: `GET /admin/exam-results/:examId`, `.../students/:studentId`, and the writes under `/admin/exams/exams/:id`. */
export type ResultState = "released" | "unreleased" | "not_entered"
export type ResultSource = "attempt" | "manual" | "manual_override"
export type ResultStateTab = "all" | ResultState

export type RosterRow = {
  studentId: string
  studentNo: string
  name: string
  courseId: string
  courseName: string
  branchId: string
  branchName: string
  marks: string | null
  grade: string | null
  remarks: string | null
  source: ResultSource | null
  state: ResultState
  releasedAt: string | null
  /** Online exams only: how many attempts the student has made. */
  attempts: number
}

export type RosterExam = {
  id: string
  title: string
  mode: "online_mcq" | "paper"
  status: "draft" | "published" | "closed"
  /** A paper exam's total, or an online exam's sum of question marks. */
  maxMarks: string | null
  resultsVisibility: "immediate" | "after_release" | "manual"
  examDate: string | null
}

export type RosterSummary = {
  students: number
  entered: number
  notEntered: number
  released: number
  average: string | null
  highest: string | null
}

export type Roster = {
  exam: RosterExam
  rows: RosterRow[]
  total: number
  summary: RosterSummary
  /** Whether the caller holds `exams.release` for this exam. Only a hint for the button: the server checks again. */
  canRelease: boolean
}

export type RosterParams = {
  examId: string
  page: number
  search: string
  courseId: string
  branchId: string
  state: string
  source: string
}

export type ResultAnswer = {
  position: number
  marks: string
  body: string
  options: { key: string; body: string; isCorrect: boolean }[]
  selected: string | null
  isCorrect: boolean | null
  awarded: string | null
}

export type ResultDetail = {
  exam: Omit<RosterExam, "examDate">
  student: { id: string; studentNo: string; name: string; courseName: string; branchName: string }
  result: { marks: string; grade: string | null; remarks: string | null; source: ResultSource; releasedAt: string | null; updatedAt: string; attemptId: string | null } | null
  attempts: { id: string; attemptNo: number; status: string; score: string | null; startedAt: string; submittedAt: string | null; counted: boolean }[]
  answers: ResultAnswer[]
  history: { at: string; actor: string | null; reason: string | null; before: { marks?: string; grade?: string | null; remarks?: string | null } | null; after: { marks?: string; grade?: string | null; remarks?: string | null } | null }[]
}

/** The body of `POST /admin/exams/exams/:id/marks`. */
export type EnterMarksInput = { entries: { studentId: string; marks: string; grade?: string; remarks?: string }[]; reason?: string }

/** The body of `POST /admin/exams/exams/:id/override`. */
export type OverrideInput = { studentId: string; marks: string; remarks?: string; reason: string }
