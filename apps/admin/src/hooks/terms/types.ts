export type TermPhase = "upcoming" | "running" | "ended"

/** One term of `GET /admin/terms`. `endsOn` is the last day (the one display date; ranges elsewhere end exclusive). */
export type TermRow = {
  id: string
  name: string
  startsOn: string
  endsOn: string
  isCurrent: boolean
  /** From the organization's local date. */
  phase: TermPhase
  /** Courses in this term that are not archived, in the branches the signed-in staff member may see. */
  courseCount: number
  /** A per-term fee has been billed in this term, so the dates can no longer change (name and current flag still can). */
  datesLocked: boolean
}

/** What `POST /admin/terms` takes. */
export type TermInput = { name: string; startsOn: string; endsOn: string; isCurrent: boolean }

/** What `PATCH /admin/terms/:id` takes: only the fields that changed. */
export type TermEdit = Partial<TermInput>

export const termPhaseLabels: Record<TermPhase, string> = {
  upcoming: "Upcoming",
  running: "Running",
  ended: "Ended",
}
