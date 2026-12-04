/** One subject of `GET /admin/subjects`, by name. Course counts are organization-wide and leave out archived courses. */
export type SubjectRow = {
  id: string
  code: string | null
  name: string
  courseCount: number
  classCount: number
  programCount: number
}

/** What the form sends. A blank code clears it. */
export type SubjectInput = { name: string; code: string | null }
