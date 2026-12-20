import type { ExamListParams } from "./types"

/** Every query key of the exams feature, from one root: invalidating `all` reaches the register, every open exam and the question picker. */
export const examKeys = {
  all: ["exams"] as const,
  lists: () => [...examKeys.all, "list"] as const,
  /** The organization's day is part of the key: what is open or closed by the clock reads differently once the day turns. */
  list: (params: ExamListParams, day: string | null) => [...examKeys.lists(), params, day] as const,
  detail: (id: string) => [...examKeys.all, "detail", id] as const,
  questions: (lecturerId: string, search: string, page: number) => [...examKeys.all, "questions", lecturerId, search, page] as const,
}
