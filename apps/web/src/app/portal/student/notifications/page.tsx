import type { Metadata } from "next"

import { StudentNotifications } from "@/components/student-notifications"

export const metadata: Metadata = {
  title: "Student Notifications",
}

export default function StudentNotificationsPage() {
  return <StudentNotifications />
}
