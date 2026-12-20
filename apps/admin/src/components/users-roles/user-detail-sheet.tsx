"use client"

import { useRef } from "react"
import type { ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { KeyRoundIcon, ShieldIcon, ShieldPlusIcon, UserCheckIcon, UserIcon, UserXIcon } from "lucide-react"

import { useOrganization } from "@/hooks/organization/use-organization"
import { formatInstant } from "@/hooks/payments/payment-view"
import type { UserAssignment, UserDetail, UserRow } from "@/hooks/users-roles/types"
import { useUserDetail } from "@/hooks/users-roles/use-users-roles"
import { assignmentBranch, canResetMfa, canToggleStatus, kindLabels, statusLabels } from "@/hooks/users-roles/users-roles-view"
import { ApiError } from "@/lib/api-client"

/**
 * One user in full: sign-in facts, the records linked to the login, and every role with its branch. The sheet keeps the row it was opened with, so a
 * refresh that moves the row does not close it. The buttons are hints for what the signed-in person may do; the server checks every action again.
 */
export function UserDetailSheet({
  row,
  me,
  open,
  onOpenChange,
  onAssign,
  onRevoke,
  onDisable,
  onEnable,
  onResetMfa,
}: {
  row: UserRow | null
  me: { userId: string | null; isRoot: boolean }
  open: boolean
  onOpenChange: (open: boolean) => void
  onAssign: (detail: UserDetail) => void
  onRevoke: (detail: UserDetail, assignment: UserAssignment) => void
  onDisable: (user: { id: string; name: string }) => void
  onEnable: (user: { id: string; name: string }) => void
  onResetMfa: (user: { id: string; name: string }) => void
}) {
  const headerRef = useRef<HTMLDivElement>(null)
  const timeZone = useOrganization().data?.timezone ?? null
  const query = useUserDetail(open && row ? row.id : null)
  const d = query.data && row && query.data.user.id === row.id ? query.data : undefined
  const status = d?.user.status ?? row?.status ?? "active"
  const at = (iso: string | null) => (iso ? formatInstant(iso, timeZone) : "Never")

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" initialFocus={headerRef} className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        {row ? (
          <>
            <SheetHeader ref={headerRef} tabIndex={-1} className="border-b p-6 pr-14 outline-none">
              <SheetTitle className="flex items-center gap-2 text-lg">
                <UserIcon className="size-5" aria-hidden="true" />
                {row.name || "Unnamed user"}
              </SheetTitle>
              <SheetDescription>{[row.email, row.username, row.phone].filter(Boolean).join(" · ") || "No contact details"}</SheetDescription>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Badge variant={status === "active" ? "secondary" : "destructive"}>{statusLabels[status]}</Badge>
                {row.kinds.map((k) => (
                  <Badge key={k} variant="outline">
                    {kindLabels[k]}
                  </Badge>
                ))}
              </div>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              {query.isError && !d ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
                  <span>{query.error instanceof ApiError ? query.error.message : "Could not load the user."}</span>
                  <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                    Try again
                  </Button>
                </div>
              ) : !d ? (
                <div role="status" className="flex flex-col gap-2">
                  <span className="sr-only">Loading the user…</span>
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-24 w-full" />
                </div>
              ) : (
                <>
                  <section aria-label="Actions" className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => onAssign(d)}>
                      <ShieldPlusIcon data-icon="inline-start" />
                      Give a role
                    </Button>
                    {d.user.status === "active" ? (
                      <Button variant="outline" size="sm" disabled={!canToggleStatus({ id: d.user.id, status: d.user.status }, me)} onClick={() => onDisable({ id: d.user.id, name: d.user.name })}>
                        <UserXIcon data-icon="inline-start" />
                        Disable
                      </Button>
                    ) : (
                      <Button variant="outline" size="sm" onClick={() => onEnable({ id: d.user.id, name: d.user.name })}>
                        <UserCheckIcon data-icon="inline-start" />
                        Enable
                      </Button>
                    )}
                    {canResetMfa({ id: d.user.id, twoFactorEnabled: d.user.twoFactorEnabled }, me) ? (
                      <Button variant="outline" size="sm" onClick={() => onResetMfa({ id: d.user.id, name: d.user.name })}>
                        <KeyRoundIcon data-icon="inline-start" />
                        Reset two-step sign-in
                      </Button>
                    ) : null}
                  </section>
                  {d.user.status === "active" && !canToggleStatus({ id: d.user.id, status: d.user.status }, me) ? <p className="-mt-3 text-xs text-muted-foreground">You cannot disable your own account.</p> : null}

                  <section aria-labelledby="ur-signin" className="flex flex-col gap-3">
                    <h3 id="ur-signin" className="text-sm font-semibold">
                      Sign-in
                    </h3>
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                      <Fact label="Last signed in" value={at(d.user.lastLoginAt)} />
                      <Fact label="Created" value={at(d.user.createdAt)} />
                      <Fact label="Two-step sign-in" value={d.user.twoFactorEnabled ? "On" : "Off"} />
                      <Fact label="Roles" value={String(d.assignments.length)} />
                    </dl>
                  </section>

                  <section aria-labelledby="ur-profiles" className="flex flex-col gap-3">
                    <h3 id="ur-profiles" className="text-sm font-semibold">
                      Linked records
                    </h3>
                    {d.profiles.length === 0 ? (
                      <p className="text-sm text-muted-foreground">This login is not linked to a lecturer, student or guardian.</p>
                    ) : (
                      <ul className="flex flex-col divide-y rounded-lg border">
                        {d.profiles.map((p) => (
                          <li key={`${p.kind}-${p.id}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                            <span>{p.label}</span>
                            <span className="text-xs text-muted-foreground">
                              {kindLabels[p.kind]}
                              {p.hint ? ` · ${p.hint}` : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section aria-labelledby="ur-roles" className="flex flex-col gap-3">
                    <h3 id="ur-roles" className="flex items-center gap-2 text-sm font-semibold">
                      <ShieldIcon className="size-4" aria-hidden="true" />
                      Roles
                    </h3>
                    {d.assignments.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No staff role. Give one to let this user work in the admin.</p>
                    ) : (
                      <ul className="flex flex-col divide-y rounded-lg border">
                        {d.assignments.map((a) => (
                          <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                            <span className="flex flex-col">
                              <span className="font-medium">{a.role}</span>
                              <span className="text-xs text-muted-foreground">{assignmentBranch(a)}</span>
                            </span>
                            <Button variant="ghost" size="sm" onClick={() => onRevoke(d, a)} aria-label={`Take away ${a.role} in ${assignmentBranch(a)}`}>
                              Take away
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </>
              )}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}
