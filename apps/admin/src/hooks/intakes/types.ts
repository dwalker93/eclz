import type { CourseStatus, IntakeStatus } from "@/lib/courses-data"

/** One intake of `GET /admin/intakes`, limited to the programs of the branches the signed-in staff member may see. `endsOn` is the last day. */
export type IntakeRow = {
  id: string
  name: string
  startsOn: string
  /** Null for an open-ended intake. */
  endsOn: string | null
  /** Null means no limit of its own. */
  capacity: number | null
  status: IntakeStatus
  program: { id: string; name: string; status: CourseStatus; branch: { id: string; name: string } }
  /** Active enrolments in this intake. */
  enrolledCount: number
}

/** What `POST /admin/intakes` takes. */
export type IntakeInput = { courseId: string; name: string; startsOn: string; endsOn: string | null; capacity: number | null; status: IntakeStatus }

/** What `PATCH /admin/intakes/:id` takes: only the fields that changed (`null` clears the last day or the capacity). The program never changes. */
export type IntakeEdit = Partial<Omit<IntakeInput, "courseId">>
