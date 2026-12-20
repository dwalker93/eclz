import type { RosterParams } from "./types"

/** Every query key of the results screen, from one root: invalidating `all` reaches the exam picker, every roster and every open result. */
export const resultKeys = {
  all: ["results"] as const,
  exams: (search: string) => [...resultKeys.all, "exams", search] as const,
  rosters: () => [...resultKeys.all, "roster"] as const,
  roster: (params: RosterParams) => [...resultKeys.rosters(), params] as const,
  detail: (examId: string, studentId: string) => [...resultKeys.all, "detail", examId, studentId] as const,
}
