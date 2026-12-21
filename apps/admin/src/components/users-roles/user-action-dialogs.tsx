"use client"

import { useState } from "react"
import type { ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Textarea } from "@workspace/ui/components/textarea"
import { KeyRoundIcon, ShieldOffIcon, Trash2Icon, UserCheckIcon, UserXIcon } from "lucide-react"

import { Field, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import type { RoleRow, UserAssignment, UserRow } from "@/hooks/users-roles/types"
import { useDeleteRole, useResetMfa, useRevokeRole, useSetUserStatus } from "@/hooks/users-roles/use-users-roles-mutations"
import { assignmentBranch } from "@/hooks/users-roles/users-roles-view"
import { ApiError } from "@/lib/api-client"

type Done = (message: string) => void
type Shared = { open: boolean; onOpenChange: (open: boolean) => void; onDone: Done }

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

/** The shell of every confirmation here: a title, what will happen, an optional extra field, and a server error shown in place. */
function Confirm({
  open,
  onOpenChange,
  icon,
  title,
  subject,
  what,
  confirmLabel,
  pendingLabel,
  destructive,
  pending,
  error,
  onConfirm,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  icon: ReactNode
  title: string
  subject: string | undefined
  what: ReactNode
  confirmLabel: string
  pendingLabel: string
  destructive?: boolean
  pending: boolean
  error: string | null
  onConfirm: () => void
  children?: ReactNode
}) {
  return (
    <Dialog
      open={open && subject !== undefined}
      onOpenChange={(next) => {
        if (!next && pending) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!pending} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {icon}
            {title}
          </DialogTitle>
          <DialogDescription>{subject}</DialogDescription>
        </DialogHeader>
        <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{what}</div>
        {children}
        <ServerError message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" variant={destructive ? "destructive" : "default"} disabled={pending} onClick={onConfirm}>
            {pending ? pendingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Disabling a login: every session ends at once and the user cannot sign in until it is enabled again. An optional reason goes into the audit trail. */
export function DisableUserDialog({ user, open, onOpenChange, onDone }: Shared & { user: Pick<UserRow, "id" | "name"> | null }) {
  const set = useSetUserStatus()
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  return (
    <Confirm
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setError(null)
          setReason("")
        }
        onOpenChange(next)
      }}
      icon={<UserXIcon className="size-4" aria-hidden="true" />}
      title="Disable user"
      subject={user?.name}
      what="Every session of this user ends now, and they cannot sign in until you enable the login again. Their roles and records stay. The last root administrator cannot be disabled."
      confirmLabel="Disable"
      pendingLabel="Disabling…"
      destructive
      pending={set.isPending}
      error={error}
      onConfirm={() => {
        if (!user) return
        setError(null)
        set.mutate(
          { id: user.id, status: "disabled", reason: reason.trim() || undefined },
          {
            onSuccess: () => {
              setReason("")
              onOpenChange(false)
              onDone(`${user.name || "The user"} was disabled and signed out.`)
            },
            onError: (e) => setError(errorText(e, "Could not disable the user.")),
          }
        )
      }}
    >
      <Field id="disable-reason" label="Reason" optional hint="Kept in the audit trail.">
        <Textarea id="disable-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} disabled={set.isPending} />
      </Field>
    </Confirm>
  )
}

/** Enabling a login again. The user signs in anew: no old session comes back. */
export function EnableUserDialog({ user, open, onOpenChange, onDone }: Shared & { user: Pick<UserRow, "id" | "name"> | null }) {
  const set = useSetUserStatus()
  const [error, setError] = useState<string | null>(null)
  return (
    <Confirm
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null)
        onOpenChange(next)
      }}
      icon={<UserCheckIcon className="size-4" aria-hidden="true" />}
      title="Enable user"
      subject={user?.name}
      what="The user can sign in again with their usual details. No earlier session comes back."
      confirmLabel="Enable"
      pendingLabel="Enabling…"
      pending={set.isPending}
      error={error}
      onConfirm={() => {
        if (!user) return
        setError(null)
        set.mutate(
          { id: user.id, status: "active" },
          {
            onSuccess: () => {
              onOpenChange(false)
              onDone(`${user.name || "The user"} was enabled.`)
            },
            onError: (e) => setError(errorText(e, "Could not enable the user.")),
          }
        )
      }}
    />
  )
}

/** Removing the authenticator of a user who lost their device: they set up a new one at their next sign-in. Root administrators only. */
export function ResetMfaDialog({ user, open, onOpenChange, onDone }: Shared & { user: Pick<UserRow, "id" | "name"> | null }) {
  const reset = useResetMfa()
  const [error, setError] = useState<string | null>(null)
  return (
    <Confirm
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null)
        onOpenChange(next)
      }}
      icon={<KeyRoundIcon className="size-4" aria-hidden="true" />}
      title="Reset two-step sign-in"
      subject={user?.name}
      what="The user's authenticator is removed and every session ends. They must set up a new authenticator at their next sign-in. Only do this once you are sure who is asking."
      confirmLabel="Reset"
      pendingLabel="Resetting…"
      destructive
      pending={reset.isPending}
      error={error}
      onConfirm={() => {
        if (!user) return
        setError(null)
        reset.mutate(user.id, {
          onSuccess: () => {
            onOpenChange(false)
            onDone(`Two-step sign-in was reset for ${user.name || "the user"}.`)
          },
          onError: (e) => setError(errorText(e, "Could not reset two-step sign-in.")),
        })
      }}
    />
  )
}

/** Taking one role assignment away. Access changes at once. The last root administrator cannot be removed. */
export function RevokeRoleDialog({ userId, userName, assignment, open, onOpenChange, onDone }: Shared & { userId: string; userName: string; assignment: UserAssignment | null }) {
  const revoke = useRevokeRole()
  const [error, setError] = useState<string | null>(null)
  return (
    <Confirm
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null)
        onOpenChange(next)
      }}
      icon={<ShieldOffIcon className="size-4" aria-hidden="true" />}
      title="Take away role"
      subject={assignment ? `${assignment.role} · ${assignmentBranch(assignment)}` : undefined}
      what={`${userName || "The user"} loses the permissions of this role ${assignment?.branchId === null ? "in every branch" : "in this branch"} straight away. The last root administrator cannot be removed.`}
      confirmLabel="Take away"
      pendingLabel="Removing…"
      destructive
      pending={revoke.isPending}
      error={error}
      onConfirm={() => {
        if (!assignment) return
        setError(null)
        revoke.mutate(
          { userId, roleName: assignment.role, roleId: assignment.roleId, branchId: assignment.branchId },
          {
            onSuccess: () => {
              onOpenChange(false)
              onDone(`${assignment.role} was taken away from ${userName || "the user"}.`)
            },
            onError: (e) => setError(errorText(e, "Could not take the role away.")),
          }
        )
      }}
    />
  )
}

/** Deleting a custom role nobody holds. */
export function DeleteRoleDialog({ role, open, onOpenChange, onDone }: Shared & { role: Pick<RoleRow, "id" | "name" | "holders"> | null }) {
  const del = useDeleteRole()
  const [error, setError] = useState<string | null>(null)
  return (
    <Confirm
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null)
        onOpenChange(next)
      }}
      icon={<Trash2Icon className="size-4" aria-hidden="true" />}
      title="Delete role"
      subject={role?.name}
      what={role && role.holders > 0 ? "Someone still holds this role. Take it away from everyone first; the server will refuse the delete until then." : "The role and its list of permissions are deleted. This cannot be undone."}
      confirmLabel="Delete"
      pendingLabel="Deleting…"
      destructive
      pending={del.isPending}
      error={error}
      onConfirm={() => {
        if (!role) return
        setError(null)
        del.mutate(role.id, {
          onSuccess: () => {
            onOpenChange(false)
            onDone(`The role ${role.name} was deleted.`)
          },
          onError: (e) => setError(errorText(e, "Could not delete the role.")),
        })
      }}
    />
  )
}
