export type Notice = { id: string; title: string; body: string; publishedAt: string; expiresAt: string | null; children?: string[] }
export type NoticeFeed = { timeZone: string; notices: Notice[] }

export type Alert = { id: string; event: string; subject: string; body: string; createdAt: string; readAt: string | null }
export type Inbox = { timeZone: string; unread: number; notifications: Alert[] }

/** Said when something is marked read, so the header's count is read again. */
export const INBOX_CHANGED = "eclz:notifications"

type With = { kind: "office" | "teacher"; name: string; course: string | null }
export type FamilyThreadSummary = { id: string; subject: string; with: With; student: string; readOnly: boolean; unread: number; lastBody: string; lastActivityAt: string }
export type FamilyThreadList = { timeZone: string; threads: FamilyThreadSummary[] }
type ShownMessage = { id: string; mine: boolean; from: string; body: string; sentAt: string }
export type FamilyThread = {
  id: string
  subject: string
  with: With
  student: string
  readOnly: boolean
  closed: boolean
  parentsCanRead: boolean
  hasOlder: boolean
  messages: ShownMessage[]
  timeZone: string
}
export type FamilyOptions = {
  children: { id: string; name: string; branches: { id: string; name: string }[]; teachers: { lecturerId: string; courseId: string; name: string; course: string }[] }[]
}
export type TeacherThreadSummary = { id: string; subject: string; course: string; student: string; from: string; relation: "parent" | "student"; unread: number; lastBody: string; lastActivityAt: string }
export type TeacherThreadList = { timeZone: string; threads: TeacherThreadSummary[] }
export type TeacherThread = {
  id: string
  subject: string
  course: string
  student: string
  from: string
  relation: "parent" | "student"
  parentsCanRead: boolean
  closed: boolean
  hasOlder: boolean
  messages: ShownMessage[]
  timeZone: string
}

/** Said when a conversation is read, so the menu's count is read again. */
export const MESSAGES_CHANGED = "eclz:messages"
