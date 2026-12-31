import {
  AwardIcon,
  BellIcon,
  BookOpenIcon,
  CalendarClockIcon,
  ClipboardCheckIcon,
  FileCheck2Icon,
  FolderOpenIcon,
  HandCoinsIcon,
  HouseIcon,
  ListChecksIcon,
  MegaphoneIcon,
  MessagesSquareIcon,
  UserRoundIcon,
} from "lucide-react"

import type { PortalNavGroup } from "@/lib/student-navigation"

/**
 * Planned lecturer portal destinations from the public portal guide. The
 * dashboard, My Courses, Timetable & Sessions, Attendance, Learning Materials,
 * Exams, Question Bank, Results, Notices, Messages, My Earnings and My Profile
 * pages are implemented; every other item is an intentionally disabled
 * placeholder. The shell leaves out the pages of switched-off features
 * (see `lecturer-features`).
 */
const teachingGroup: PortalNavGroup = {
  label: "Teaching",
  items: [
    {
      title: "My Courses",
      icon: BookOpenIcon,
      url: "/portal/lecturer/courses",
    },
    {
      title: "Timetable & Sessions",
      icon: CalendarClockIcon,
      url: "/portal/lecturer/timetable",
    },
    {
      title: "Attendance",
      icon: ClipboardCheckIcon,
      url: "/portal/lecturer/attendance",
    },
    {
      title: "Learning Materials",
      icon: FolderOpenIcon,
      url: "/portal/lecturer/materials",
    },
  ],
}

const assessmentGroup: PortalNavGroup = {
  label: "Assessment",
  items: [
    {
      title: "Exams",
      icon: FileCheck2Icon,
      url: "/portal/lecturer/exams",
    },
    {
      title: "Question Bank",
      icon: ListChecksIcon,
      url: "/portal/lecturer/questions",
    },
    {
      title: "Results",
      icon: AwardIcon,
      url: "/portal/lecturer/results",
    },
  ],
}

const accountGroup: PortalNavGroup = {
  label: "Account",
  items: [
    {
      title: "My Profile",
      icon: UserRoundIcon,
      url: "/portal/lecturer/profile",
    },
  ],
}

export const lecturerNav: PortalNavGroup[] = [
  {
    items: [{ title: "Dashboard", icon: HouseIcon, url: "/portal/lecturer" }],
  },
  teachingGroup,
  assessmentGroup,
  {
    label: "Communication",
    items: [
      {
        title: "Notices",
        icon: MegaphoneIcon,
        url: "/portal/lecturer/notices",
      },
      {
        title: "Messages",
        icon: MessagesSquareIcon,
        url: "/portal/lecturer/messages",
      },
      { title: "Notifications", icon: BellIcon, disabled: true },
    ],
  },
  {
    label: "Earnings",
    items: [
      {
        title: "My Earnings",
        icon: HandCoinsIcon,
        url: "/portal/lecturer/earnings",
      },
    ],
  },
  accountGroup,
]
