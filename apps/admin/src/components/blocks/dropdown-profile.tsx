import { Fragment, useState } from "react"
import type { ReactElement } from "react"

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@workspace/ui/components/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu"
import {
  CirclePlusIcon,
  CreditCardIcon,
  LogOutIcon,
  SettingsIcon,
  SquarePenIcon,
  UserIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react"

import { api, ApiError } from "@/lib/api-client"

type Props = {
  trigger: ReactElement
  defaultOpen?: boolean
  align?: "start" | "center" | "end"
}

type ProfileMenuItem = {
  icon: LucideIcon
  label: string
  variant?: "destructive"
  action?: "sign-out"
}

const profileMenuSections: { id: string; items: ProfileMenuItem[] }[] = [
  {
    id: "account",
    items: [
      { icon: UserIcon, label: "My account" },
      { icon: SettingsIcon, label: "Settings" },
      { icon: CreditCardIcon, label: "Billing" },
    ],
  },
  {
    id: "team",
    items: [
      { icon: UsersIcon, label: "Manage team" },
      { icon: SquarePenIcon, label: "Customization" },
      { icon: CirclePlusIcon, label: "Add team account" },
    ],
  },
  {
    id: "session",
    items: [{ icon: LogOutIcon, label: "Logout", variant: "destructive", action: "sign-out" }],
  },
]

/**
 * Ends the session on the server and goes to the sign-in page only once the server confirmed it. If the call failed the session may still be valid
 * (the cookie is cleared only by a successful answer), so the page stays and the caller shows the error and lets the person try again.
 */
async function signOut(): Promise<string | null> {
  try {
    await api("/auth/sign-out", { method: "POST" })
  } catch (e) {
    return e instanceof ApiError ? e.message : "Could not sign out. Check your connection and try again."
  }
  window.location.assign("/login")
  return null
}

const ProfileDropdown = ({
  trigger,
  defaultOpen,
  align = "end",
}: Props) => {
  const [signOutError, setSignOutError] = useState<string | null>(null)
  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent className="w-80" align={align}>
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center gap-4 px-4 py-2.5 font-normal">
            <div className="relative">
              <Avatar size="lg">
                <AvatarImage
                  src="https://cdn.shadcnstudio.com/ss-assets/avatar/avatar-1.png"
                  alt="John Doe"
                />
                <AvatarFallback>JD</AvatarFallback>
              </Avatar>
              <span className="absolute right-0 bottom-0 block size-2 rounded-full bg-green-600 ring-2 ring-card" />
            </div>
            <div className="flex flex-1 flex-col items-start">
              <span className="text-lg font-semibold text-foreground">
                John Doe
              </span>
              <span className="text-base text-muted-foreground">
                john.doe@example.com
              </span>
            </div>
          </DropdownMenuLabel>
        </DropdownMenuGroup>

        {profileMenuSections.map((section) => (
          <Fragment key={section.id}>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {section.items.map(({ icon: Icon, label, variant, action }) => (
                <DropdownMenuItem
                  key={label}
                  variant={variant}
                  className="gap-2 px-4 py-2.5 text-base"
                  // Stay open after a click on Logout, so a failure can be shown here and tried again.
                  closeOnClick={action === "sign-out" ? false : undefined}
                  onClick={action === "sign-out" ? async () => setSignOutError(await signOut()) : undefined}
                >
                  <Icon
                    className={
                      variant === "destructive"
                        ? "size-5"
                        : "size-5 text-foreground"
                    }
                  />
                  <span>{label}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </Fragment>
        ))}
        {signOutError ? (
          <p role="alert" className="px-4 py-2 text-sm text-destructive">
            {signOutError}
          </p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default ProfileDropdown
