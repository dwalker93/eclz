export type AttendanceStatus = "present" | "late" | "absent" | "excused"
export type SessionTab = "today" | "upcoming" | "past" | "cancelled"
export type DeliveryMode = "physical" | "online" | "hybrid"
export type SessionStatus = "scheduled" | "held" | "cancelled"
export type AttendedVia = "physical" | "online"

export type SessionCounts = Record<SessionTab, number>

export interface SessionRow {
  id: string
  courseId: string
  courseName: string
  branchId: string
  branchName: string
  sessionDate: string
  startsAt: string
  endsAt: string
  topic: string | null
  deliveryMode: DeliveryMode
  meetingProvider: string | null
  status: SessionStatus
  attendanceEnabled: boolean
  expected: number
  present: number
  late: number
  absent: number
  excused: number
  unmarked: number
  canMark: boolean
}

export interface SessionList {
  sessions: SessionRow[]
  total: number
  counts: SessionCounts
}

export interface SessionListParams {
  tab: SessionTab
  page: number
  search: string
  branchId: string
  courseId: string
  from: string
  to: string
}

export interface OptionCourse {
  id: string
  name: string
  branchId: string
  branchName: string
  kind: string
  status: string
  deliveryMode: DeliveryMode
  attendanceEnabled: boolean
  creatable: boolean
  intakes: { id: string; name: string; status: string }[]
}

export interface SessionOptions {
  branches: { id: string; name: string }[]
  courses: OptionCourse[]
  canCreate: boolean
}

export interface RosterStudent {
  studentId: string
  studentNo: string
  name: string
  enrollmentId: string
  restricted: boolean
  status: AttendanceStatus | null
  attendedVia: AttendedVia | null
  note: string | null
}

export interface RosterSession {
  id: string
  courseId: string
  sessionDate: string
  startsAt: string
  endsAt: string
  topic: string | null
  deliveryMode: DeliveryMode
  status: SessionStatus
}

export interface Roster {
  session: RosterSession
  students: RosterStudent[]
}

export interface MarkEntry {
  studentId: string
  status: AttendanceStatus
  attendedVia?: AttendedVia
  note?: string
}

export interface MarkResult {
  marked: number
  changed: number
  notifications: number
}

export interface QrResult {
  studentId: string
  studentNo: string
  name: string
  status: AttendanceStatus
  alreadyMarked: boolean
}

export interface CreateSessionInput {
  courseId: string
  sessionDate: string
  startsAt: string
  endsAt: string
  intakeId?: string | null
  topic?: string
  deliveryMode?: DeliveryMode
  meeting?: { provider: "zoom" | "teams" | "other"; url?: string }
}

/** A row's draft in the roster sheet: what the person picked, not yet saved. */
export interface DraftMark {
  status: AttendanceStatus | null
  attendedVia: AttendedVia | ""
  note: string
}
