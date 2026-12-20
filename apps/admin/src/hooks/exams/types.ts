/** The shapes of the exams endpoints: `GET /admin/exams`, `GET /admin/exams/:id`, `GET /admin/questions` and the authoring writes under `/admin/exams/exams`. */
export type ExamStatus = "draft" | "published" | "closed"
export type ExamTab = "all" | ExamStatus
export type ExamMode = "online_mcq" | "paper"
export type AttemptScoring = "best" | "latest"
export type ResultsVisibility = "immediate" | "after_release" | "manual"

/** The server counts each standing, ignoring the status filter; "all" is their sum. */
export type ExamCounts = Record<ExamStatus, number>

export type ExamCourse = { id: string; name: string; branchId: string; branchName: string }

export type ExamRow = {
  id: string
  lecturerId: string
  lecturerName: string
  title: string
  mode: ExamMode
  status: ExamStatus
  /** Paper exams only (YYYY-MM-DD). */
  examDate: string | null
  /** A paper exam's total, or an online exam's sum of question marks once published. */
  maxMarks: string | null
  opensAt: string | null
  closesAt: string | null
  createdAt: string
  courses: ExamCourse[]
  questionCount: number
}

export type ExamList = { exams: ExamRow[]; total: number; counts: ExamCounts }

export type ExamListParams = {
  page: number
  tab: ExamTab
  search: string
  mode: string
  courseId: string
  branchId: string
}

export type ExamOption = { key: string; body: string; isCorrect: boolean }

export type ExamQuestion = {
  id: string
  questionId: string
  position: number
  marks: string
  body: string
  explanation: string | null
  /** True once the exam is published: the text is the frozen copy, not the bank's. */
  frozen: boolean
  options: ExamOption[]
}

export type ExamDetail = {
  exam: ExamRow
  settings: {
    weight: string | null
    timeLimitMinutes: number | null
    maxAttempts: number | null
    attemptScoring: AttemptScoring
    shuffleQuestions: boolean
    lockAnswers: boolean
    resultsVisibility: ResultsVisibility
  }
  questions: ExamQuestion[]
  attempts: { total: number; students: number; inProgress: number; submitted: number; expired: number }
  results: { count: number; released: number; average: string | null; highest: string | null }
  /** Whether the caller holds `exams.release` for this exam. Only a hint for the buttons: the server checks again. */
  canRelease: boolean
}

export type BankQuestion = { id: string; body: string; imageFileId: string | null; defaultMarks: string; createdAt: string; optionCount: number }
export type BankQuestionList = { questions: BankQuestion[]; total: number }

/** The body of `POST /admin/exams/exams`. An online exam sends its window and attempts, a paper exam its date and total. */
export type CreateExamInput = {
  lecturerId: string
  title: string
  mode: ExamMode
  courseIds: string[]
  examDate?: string
  maxMarks?: string
  weight?: string
  opensAt?: string
  closesAt?: string
  timeLimitMinutes?: number
  maxAttempts?: number
  attemptScoring?: AttemptScoring
  shuffleQuestions?: boolean
  lockAnswers?: boolean
  resultsVisibility?: ResultsVisibility
}

export type SetQuestionsInput = { questions: { questionId: string; marks?: string }[] }
