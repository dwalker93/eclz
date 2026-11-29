import {
  AwardIcon,
  BellIcon,
  BookOpenIcon,
  CalendarClockIcon,
  ClipboardCheckIcon,
  HouseIcon,
  MegaphoneIcon,
  MessagesSquareIcon,
  ReceiptTextIcon,
  UserRoundIcon,
  UsersRoundIcon,
  WalletCardsIcon,
} from "lucide-react"

import type { PortalNavGroup } from "@/lib/student-navigation"

/**
 * Parent portal destinations from the public portal guide. Every parent page is
 * implemented; items are kept as data so the sidebar and footer stay in sync.
 * Parent pages only ever show children linked to this guardian.
 */
export const parentNav: PortalNavGroup[] = [
  {
    items: [{ title: "Dashboard", icon: HouseIcon, url: "/portal" }],
  },
  {
    label: "Family",
    items: [
      {
        title: "My Children",
        icon: UsersRoundIcon,
        url: "/portal/children",
      },
      { title: "Courses", icon: BookOpenIcon, url: "/portal/courses" },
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
        title: "Exams & Results",
        icon: AwardIcon,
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
      {
        title: "Receipts",
        icon: ReceiptTextIcon,
        url: "/portal/receipts",
      },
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
      {
        title: "Notifications",
        icon: BellIcon,
        url: "/portal/notifications",
      },
    ],
  },
  {
    label: "Account",
    items: [
      {
        title: "My Profile",
        icon: UserRoundIcon,
        url: "/portal/profile",
      },
    ],
  },
]
