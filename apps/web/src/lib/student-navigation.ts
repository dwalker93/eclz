import {
  BellIcon,
  BookOpenIcon,
  CalendarClockIcon,
  ClipboardCheckIcon,
  FileCheck2Icon,
  FolderOpenIcon,
  HouseIcon,
  LibraryBigIcon,
  MegaphoneIcon,
  MessagesSquareIcon,
  ReceiptTextIcon,
  UserRoundIcon,
  WalletCardsIcon,
  type LucideIcon,
} from "lucide-react"

export type StudentNavItem = {
  title: string
  icon: LucideIcon
  url?: string
  disabled?: boolean
}

export type StudentNavGroup = {
  label?: string
  items: StudentNavItem[]
}

/**
 * Planned student portal destinations from the public portal guide.
 * The dashboard, My Courses, Timetable, Attendance and Learning Materials are
 * implemented. All other items are intentionally shown as disabled placeholders.
 */
export const studentNav: StudentNavGroup[] = [
  {
    items: [{ title: "Dashboard", icon: HouseIcon, url: "/portal" }],
  },
  {
    label: "Learning",
    items: [
      {
        title: "My Courses",
        icon: BookOpenIcon,
        url: "/portal/courses",
      },
      {
        title: "Timetable",
        icon: CalendarClockIcon,
        url: "/portal/timetable",
      },
      {
        title: "Attendance",
        icon: ClipboardCheckIcon,
        url: "/portal/attendance",
      },
      {
        title: "Learning Materials",
        icon: LibraryBigIcon,
        url: "/portal/materials",
      },
      {
        title: "Exams & Results",
        icon: FileCheck2Icon,
        url: "/portal/exams",
      },
    ],
  },
  {
    label: "Fees",
    items: [
      {
        title: "Invoices & Payments",
        icon: WalletCardsIcon,
        url: "/portal/billing",
      },
      { title: "Receipts", icon: ReceiptTextIcon, disabled: true },
    ],
  },
  {
    label: "Communication",
    items: [
      {
        title: "Notices",
        icon: MegaphoneIcon,
        url: "/portal/notices",
      },
      {
        title: "Messages",
        icon: MessagesSquareIcon,
        url: "/portal/messages",
      },
      { title: "Notifications", icon: BellIcon, disabled: true },
    ],
  },
  {
    label: "Account",
    items: [
      { title: "My Profile", icon: UserRoundIcon, url: "/portal/profile" },
    ],
  },
]

export type PortalNavItem = StudentNavItem
export type PortalNavGroup = StudentNavGroup
