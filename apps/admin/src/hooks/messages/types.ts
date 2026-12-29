/** What the message routes return. Times are ISO text, shown in `timezone`. */
export type ThreadPerson = { id: string; name: string }
export type StaffOption = ThreadPerson & { roles: string[]; branches: string[] }
/** Set on a family's conversation with a branch office. */
export type OfficeInfo = { branch: string; student: string; from: string; relation: "parent" | "student" }
export type ThreadSummary = {
  office: OfficeInfo | null
  id: string
  subject: string
  course: { id: string; name: string } | null
  others: ThreadPerson[]
  lastMessage: { senderId: string; body: string; sentAt: string } | null
  lastActivityAt: string
  unread: number
}
export type ThreadList = { threads: ThreadSummary[]; matching: number; total: number; unreadThreads: number; timezone: string }
export type ThreadMessage = { id: string; senderId: string; senderName: string; body: string; sentAt: string }
export type Thread = {
  office: OfficeInfo | null
  id: string
  subject: string
  course: { id: string; name: string } | null
  participants: ThreadPerson[]
  messages: ThreadMessage[]
  hasOlder: boolean
  /** Someone other than the caller has written here, whether or not that message is on the page. */
  hasIncoming: boolean
  timezone: string
}
export type NewThread = { subject: string; participantIds: string[]; courseId: string | null; body: string }
