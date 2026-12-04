/** One lecturer of `GET /admin/lecturers`, by name. Branches and course counts are limited to the branches the signed-in staff member may see. */
export type LecturerRow = {
  id: string
  fullName: string
  qualification: string | null
  bio: string | null
  /** Read only: the portal switch and the login come with the Users flow. */
  portalEnabled: boolean
  hasAccount: boolean
  createdAt: string
  branches: { id: string; name: string }[]
  /** Assigned courses that are not archived. */
  courseCount: number
}

/** What the form sends. A blank qualification or bio clears it; `branchIds` replaces the set. */
export type LecturerInput = {
  fullName: string
  qualification: string | null
  bio: string | null
  branchIds: string[]
}
