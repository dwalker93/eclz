import type { CourseKind, CourseStatus, DeliveryMode } from "@/lib/courses-data"

/** One weekly slot of `GET /admin/schedule-slots`, limited to the branches the signed-in staff member may see. Times are "HH:MM"; weekday 1 is Monday. */
export type SlotRow = {
  id: string
  weekday: number
  startsAt: string
  endsAt: string
  room: string | null
  intake: { id: string; name: string } | null
  branch: { id: string; name: string }
  course: {
    id: string
    name: string
    kind: CourseKind
    status: CourseStatus
    deliveryMode: DeliveryMode
    subjectName: string
    grades: { id: string; name: string }[]
    lecturers: { id: string; fullName: string }[]
  }
}

/** One dated session of `GET /admin/schedule-slots/sessions`. Read only here: attendance makes, cancels and marks them. */
export type SessionRow = {
  id: string
  courseId: string
  courseName: string
  branchName: string
  sessionDate: string
  startsAt: string
  endsAt: string
  /** The stored start time, with its seconds: what the page marker carries (`startsAt` is the display time). */
  startsAtExact: string
  /** The organization day the page was cut at; later pages keep it. */
  asOf: string
  topic: string | null
  deliveryMode: DeliveryMode
  status: "scheduled" | "held" | "cancelled"
  meetingProvider: "zoom" | "teams" | "other" | null
}

/** What `POST /admin/schedule-slots` takes. `intakeId` is for a program's slot only. */
export type SlotInput = {
  courseId: string
  intakeId: string | null
  weekday: number
  startsAt: string
  endsAt: string
  room: string | null
}

/** What the edit form sends: only the fields the person changed. The class of a slot never changes. */
export type SlotEdit = Partial<Omit<SlotInput, "courseId">>
