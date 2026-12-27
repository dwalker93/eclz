import { useState } from "react"
import type { ReactElement } from "react"

import { Avatar, AvatarFallback } from "@workspace/ui/components/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu"
import { LogOutIcon, UserIcon } from "lucide-react"

import { accountView } from "@/hooks/receipts/receipt-view"
import { useAccount } from "@/hooks/receipts/use-receipts"
import { api, ApiError } from "@/lib/api-client"

type Props = {
  trigger: ReactElement
  defaultOpen?: boolean
  align?: "start" | "center" | "end"
}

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
  const { name, contact, initials } = accountView(useAccount().data)
  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent className="w-72" align={align}>
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center gap-3 px-4 py-2.5 font-normal">
            <Avatar size="lg">
              <AvatarFallback>{initials || <UserIcon className="size-4" aria-hidden="true" />}</AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-1 flex-col items-start">
              <span className="max-w-full truncate text-base font-semibold text-foreground">{name}</span>
              {contact ? <span className="max-w-full truncate text-sm text-muted-foreground">{contact}</span> : null}
            </div>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {/* Stays open after a click, so a failure can be shown here and tried again. */}
          <DropdownMenuItem
            variant="destructive"
            className="gap-2 px-4 py-2.5 text-base"
            closeOnClick={false}
            onClick={async () => setSignOutError(await signOut())}
          >
            <LogOutIcon className="size-5" />
            <span>Logout</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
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
