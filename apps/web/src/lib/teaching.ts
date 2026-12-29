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
