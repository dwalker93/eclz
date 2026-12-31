import type { ClassRow, Timetable } from "@/lib/school"

export type TeachingDashboard = { fullName: string; today: string; classesToday: ClassRow[]; nextClass: ClassRow | null; activeCourses: number; students: number }
export type TaughtCourse = {
  id: string
  name: string
  status: string
  deliveryMode: string
  subjectName: string
  branchName: string
  students: number
  times: { intakeName: string | null; weekday: number; startsAt: string; endsAt: string; room: string | null }[]
}
export type Roster = { courseName: string; students: { enrollmentId: string; studentNo: string; fullName: string; intakeName: string | null; startsOn: string | null }[] }
export type TeachingTimetable = Timetable
export type TeacherProfile = { fullName: string; qualification: string | null; bio: string | null; email: string | null; phone: string | null; branches: string[]; courses: string[] }

export type TaughtClass = {
  id: string
  courseName: string
  intakeName: string | null
  date: string
  startsAt: string
  endsAt: string
  topic: string | null
  deliveryMode: string
  cancelled: boolean
  students: number
  unmarked: number
  attended: number
  hasMarks: boolean
}
export type AddableCourse = {
  id: string
  name: string
  deliveryMode: string
  canAdd: boolean
  intakes: { id: string; name: string }[]
  times: { intakeId: string | null; weekday: number; startsAt: string; endsAt: string }[]
}
export type Classes = { today: string; month: string; previous: string; next: string; courses: AddableCourse[]; classes: TaughtClass[] }
export type Mark = "present" | "late" | "absent" | "excused"
export type Register = {
  id: string
  courseName: string
  intakeName: string | null
  date: string
  startsAt: string
  endsAt: string
  deliveryMode: string
  cancelled: boolean
  future: boolean
  students: { studentId: string; studentNo: string; name: string; status: Mark | null; attendedVia: "physical" | "online" | null; usualMode: string | null; note: string | null }[]
}
