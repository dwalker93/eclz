"use client"

import { useRef } from "react"
import type { ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { InfoIcon, KeyRoundIcon, PencilIcon, PhoneIcon, UnlinkIcon, UserIcon, XIcon } from "lucide-react"

import { useGuardianDetail } from "@/hooks/guardians/use-guardians"
import { formatPhone, resetBlockedReason, studentStatusLabels } from "@/hooks/guardians/guardians-view"
import type { GuardianDetail, GuardianRow } from "@/hooks/guardians/types"
import { useOrganization } from "@/hooks/organization/use-organization"
import { formatInstant } from "@/hooks/payments/payment-view"
import { ApiError } from "@/lib/api-client"

/**
 * One guardian in full: contact and identity, the children the viewer may see, and the parent login. The sheet keeps the row it was opened with, so a
 * refresh that moves the row does not close it. The buttons are hints; the server checks every action again.
 */
export function GuardianDetailSheet({
  row,
  open,
  onOpenChange,
  onEdit,
  onPhone,
  onReset,
  onUnlink,
  notice,
  onDismissNotice,
}: {
  notice: string | null
  onDismissNotice: () => void
  row: GuardianRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEdit: (guardian: GuardianDetail["guardian"]) => void
  onPhone: (guardian: GuardianDetail["guardian"]) => void
  onReset: (guardian: GuardianDetail["guardian"]) => void
  onUnlink: (guardian: GuardianDetail["guardian"], student: GuardianDetail["students"][number]) => void
}) {
  const headerRef = useRef<HTMLDivElement>(null)
  const timeZone = useOrganization().data?.timezone ?? null
  const query = useGuardianDetail(open && row ? row.id : null)
  const d = query.data && row && query.data.guardian.id === row.id ? query.data : undefined
  const at = (iso: string | null) => (iso ? formatInstant(iso, timeZone) : "Never")
  const blocked = d ? resetBlockedReason(d.login) : null

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" initialFocus={headerRef} className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        {row ? (
          <>
            <SheetHeader ref={headerRef} tabIndex={-1} className="border-b p-6 pr-14 outline-none">
              <SheetTitle className="flex items-center gap-2 text-lg">
                <UserIcon className="size-5" aria-hidden="true" />
                {/* The fresh detail when it is here, so the header agrees with the contact section after an edit; the row while it loads. */}
                {d ? d.guardian.fullName : row.fullName}
              </SheetTitle>
              <SheetDescription>{formatPhone(d ? d.guardian.phone : row.phone)}</SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              {notice ? (
                <div role="status" className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                  <div className="flex items-start gap-2">
                    <InfoIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span>{notice}</span>
                  </div>
                  <Button variant="ghost" size="icon-xs" onClick={onDismissNotice} aria-label="Dismiss notice">
                    <XIcon />
                  </Button>
                </div>
              ) : null}
              {query.isError && !d ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
                  <span>{query.error instanceof ApiError ? query.error.message : "Could not load the guardian."}</span>
                  <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                    Try again
                  </Button>
                </div>
              ) : !d ? (
                <div role="status" className="flex flex-col gap-2">
                  <span className="sr-only">Loading the guardian…</span>
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-24 w-full" />
                </div>
              ) : (
                <>
                  <section aria-label="Actions" className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => onEdit(d.guardian)}>
                      <PencilIcon data-icon="inline-start" />
                      Edit guardian
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => onPhone(d.guardian)}>
                      <PhoneIcon data-icon="inline-start" />
                      Change phone
                    </Button>
                    <Button variant="outline" size="sm" disabled={blocked !== null} onClick={() => onReset(d.guardian)}>
                      <KeyRoundIcon data-icon="inline-start" />
                      Reset password
                    </Button>
                  </section>
                  {blocked ? <p className="-mt-3 text-xs text-muted-foreground">{blocked}</p> : null}

                  <section aria-labelledby="gd-contact" className="flex flex-col gap-3">
                    <h3 id="gd-contact" className="text-sm font-semibold">
                      Contact and identity
                    </h3>
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                      <Fact label="Phone" value={formatPhone(d.guardian.phone)} />
                      <Fact label="Email" value={d.guardian.email ?? "None"} />
                      <Fact label="NIC" value={d.guardian.nic ?? "None"} />
                      <Fact label="Added" value={at(d.guardian.createdAt)} />
                      <div className="col-span-2">
                        <Fact label="Address" value={d.guardian.address ?? "None"} />
                      </div>
                    </dl>
                  </section>

                  <section aria-labelledby="gd-students" className="flex flex-col gap-3">
                    <h3 id="gd-students" className="text-sm font-semibold">
                      Students
                    </h3>
                    {d.students.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Not linked to a student yet.</p>
                    ) : (
                      <ul className="flex flex-col divide-y rounded-lg border">
                        {d.students.map((s) => (
                          <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                            <span className="flex flex-col">
                              <span className="flex flex-wrap items-center gap-2 font-medium">
                                {s.fullName}
                                {s.isPrimary ? <Badge variant="secondary">Primary</Badge> : null}
                                {s.status !== "active" ? <Badge variant="outline">{studentStatusLabels[s.status]}</Badge> : null}
                              </span>
                              <span className="text-xs text-muted-foreground">{[s.studentNo, s.relationship, s.branches.join(", ")].filter(Boolean).join(" · ")}</span>
                            </span>
                            <Button variant="ghost" size="sm" onClick={() => onUnlink(d.guardian, s)} aria-label={`Remove ${d.guardian.fullName} from ${s.fullName}`}>
                              <UnlinkIcon data-icon="inline-start" />
                              Remove
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {d.hiddenStudents > 0 ? <p className="text-xs text-muted-foreground">{d.hiddenStudents === 1 ? "1 more student is" : `${d.hiddenStudents} more students are`} in branches you do not manage.</p> : null}
                  </section>

                  <section aria-labelledby="gd-login" className="flex flex-col gap-3">
                    <h3 id="gd-login" className="text-sm font-semibold">
                      Parent login
                    </h3>
                    {d.login.hasLogin ? (
                      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                        <Fact label="Username" value={d.login.username ?? "–"} />
                        <Fact label="Login" value={d.login.status === "disabled" ? "Disabled" : "Active"} />
                        <Fact label="Parent portal" value={d.guardian.portalEnabled ? "On" : "Off"} />
                        <Fact label="Last signed in" value={at(d.login.lastLoginAt)} />
                      </dl>
                    ) : (
                      <p className="text-sm text-muted-foreground">No login yet. One is created when the guardian is linked to a student.</p>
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
      <dd className="break-words">{value}</dd>
    </div>
  )
}
