import type { GradeStage } from "@/lib/students-data"

/** One grade of `GET /admin/grade-levels`, in ordinal order. */
export type GradeLevelRow = {
  id: string
  name: string
  stage: GradeStage
  ordinal: number
  /** Active students whose current grade this is. */
  studentCount: number
  /** Courses serving this grade that are not archived. */
  courseCount: number
}

/** What the form sends. The ordinal is never sent: a new grade goes last and an existing one keeps its place. */
export type GradeLevelInput = { name: string; stage: GradeStage }
