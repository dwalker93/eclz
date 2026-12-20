/** The shapes of the question bank endpoints: `GET /admin/question-bank`, `GET /admin/question-bank/:id` and the writes under `/admin/exams/questions`. */
export type BankRow = {
  id: string
  lecturerId: string
  lecturerName: string
  body: string
  /** The bank only shows that an image is attached; uploading waits for the file-storage decision. */
  imageFileId: string | null
  defaultMarks: string
  createdAt: string
  optionCount: number
  usedInExams: number
}

export type BankList = { questions: BankRow[]; total: number }

export type BankListParams = { page: number; search: string; lecturerId: string }

export type BankOption = { key: string; body: string; isCorrect: boolean }

export type BankExamRef = {
  id: string
  title: string
  status: "draft" | "published" | "closed"
  mode: "online_mcq" | "paper"
  marks: string
  /** True once the exam holds its own frozen copy of the question (G4). */
  frozen: boolean
}

export type BankDetail = {
  question: {
    id: string
    lecturerId: string
    lecturerName: string
    body: string
    imageFileId: string | null
    explanation: string | null
    defaultMarks: string
    createdAt: string
    options: BankOption[]
  }
  exams: BankExamRef[]
}

/** The body of `POST /admin/exams/questions` and `PUT /admin/exams/questions/:id`. */
export type QuestionInput = {
  lecturerId?: string
  body: string
  options: { body: string; isCorrect: boolean }[]
  defaultMarks?: string
  explanation?: string
  /** An update replaces everything, so an image the question has must be sent back or it is dropped. */
  imageFileId?: string
}
