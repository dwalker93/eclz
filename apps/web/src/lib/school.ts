import { dayText } from "@/lib/billing"

export type ClassRow = {
  id: string
  courseName: string
  date: string
  startsAt: string
  endsAt: string
  room: string | null
  topic: string | null
  deliveryMode: string
  cancelled: boolean
  meetingUrl: string | null
}
export type AttendanceSummary = { present: number; late: number; absent: number; excused: number; sessions: number; rate: number | null }
export type Home = {
  student: { id: string; fullName: string; studentNo: string; grade: string | null; branches: string[] }
  today: string
  nextClass: ClassRow | null
  attendance: AttendanceSummary
  activeCourses: number
  outstanding: string
}
export type CourseRow = {
  enrollmentId: string
  courseName: string
  subjectName: string
  branchName: string
  intakeName: string | null
  deliveryMode: string
  status: string
  current: boolean
  blocked: string | null
  enrolledOn: string
  startsOn: string
  teachers: string[]
  times: { weekday: number; startsAt: string; endsAt: string; room: string | null }[]
}
export type Courses = { courses: CourseRow[] }
export type Timetable = {
  today: string
  from: string
  to: string
  previous: string
  next: string
  classes: ClassRow[]
  usual: { id: string; courseName: string; date: string; startsAt: string; endsAt: string; room: string | null }[]
}
export type AttendanceLog = {
  summary: AttendanceSummary
  classes: { sessionId: string; courseName: string; date: string; startsAt: string; topic: string | null; status: string }[]
  courses: { id: string; name: string }[]
  months: string[]
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
export const weekdayName = (n: number) => WEEKDAYS[n - 1] ?? ""
/** "Wednesday, 10 Mar 2027" */
export const longDay = (day: string) => `${weekdayName(((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1)}, ${dayText(day)}`
export const monthText = (month: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`))

export const modeText = (mode: string) => (mode === "online" ? "Online" : mode === "hybrid" ? "In class and online" : "In class")
export const statusText = (status: string) => status.charAt(0).toUpperCase() + status.slice(1)

export function courseStateText(c: CourseRow, today?: string): string {
  if (c.current) return today && c.startsOn > today ? "Starting soon" : "Current"
  return c.status === "completed" ? "Completed" : c.status === "dropped" ? "Dropped" : "Ended"
}

/** Why a current course is closed to the student, in words for the family. */
export function blockedText(reason: string | null): string | null {
  if (reason === "restricted") return "Access is limited. Please contact the office."
  if (reason === "not_started") return "Has not started yet."
  return null
}
