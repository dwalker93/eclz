"use client"

import { useState } from "react"
import type { FormEvent, ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { KeyRoundIcon, PhoneIcon, UnlinkIcon } from "lucide-react"

import { Field, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { formatPhone } from "@/hooks/guardians/guardians-view"
import { useChangeGuardianPhone, useResetGuardianPassword, useUnlinkGuardian } from "@/hooks/guardians/use-guardian-mutations"
import { parsePhone, phoneKey } from "@/hooks/students/student-form"
import { ApiError } from "@/lib/api-client"

type Shared = { open: boolean; onOpenChange: (open: boolean) => void; onDone: (message: string) => void }
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

function Confirm({ open, onOpenChange, icon, title, subject, what, confirmLabel, pendingLabel, destructive, pending, error, onConfirm }: {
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

/** Resetting a parent's password: the server gives the parent a new first password and ends their sessions. */
export function ResetGuardianPasswordDialog({ guardian, ...shared }: Shared & { guardian: { id: string; fullName: string } | null }) {
  const reset = useResetGuardianPassword()
  const [error, setError] = useState<string | null>(null)
  return (
    <Confirm
      open={shared.open}
      onOpenChange={(next) => {
        if (!next) setError(null)
        shared.onOpenChange(next)
      }}
      icon={<KeyRoundIcon className="size-4" aria-hidden="true" />}
      title="Reset password"
      subject={guardian?.fullName}
      what="The parent's password and authenticator are cleared and every session ends. They sign in again with their phone number and a code sent to it, and set a new password. Refused when the login is also staff or a lecturer."
      confirmLabel="Reset password"
      pendingLabel="Resetting…"
      pending={reset.isPending}
      error={error}
      onConfirm={() => {
        if (!guardian) return
        setError(null)
        reset.mutate(guardian.id, {
          onSuccess: () => {
            shared.onOpenChange(false)
            shared.onDone(`${guardian.fullName}'s password was reset and they were signed out.`)
          },
          onError: (e) => setError(errorText(e, "Could not reset the password.")),
        })
      }}
    />
  )
}

/** Unlinking a guardian from one student; the guardian record and their other children stay. */
export function UnlinkGuardianDialog({ target, ...shared }: Shared & { target: { guardianId: string; guardianName: string; studentId: string; studentName: string } | null }) {
  const unlink = useUnlinkGuardian()
  const [error, setError] = useState<string | null>(null)
  return (
    <Confirm
      open={shared.open}
      onOpenChange={(next) => {
        if (!next) setError(null)
        shared.onOpenChange(next)
      }}
      icon={<UnlinkIcon className="size-4" aria-hidden="true" />}
      title="Remove from student"
      subject={target ? `${target.guardianName} and ${target.studentName}` : undefined}
      what="The guardian is no longer linked to this student. Their record, their login and their other children stay. A student under the age limit must keep at least one guardian, and the server refuses the last one."
      confirmLabel="Remove"
      pendingLabel="Removing…"
      destructive
      pending={unlink.isPending}
      error={error}
      onConfirm={() => {
        if (!target) return
        setError(null)
        unlink.mutate(
          { studentId: target.studentId, guardianId: target.guardianId },
          {
            onSuccess: () => {
              shared.onOpenChange(false)
              shared.onDone(`${target.guardianName} was removed from ${target.studentName}.`)
            },
            onError: (e) => setError(errorText(e, "Could not remove the guardian.")),
          }
        )
      }}
    />
  )
}

/** Changing the phone number: it is also the parent's login name, so their sessions end and they sign in again with the new number. */
export function ChangePhoneDialog({ guardian, ...shared }: Shared & { guardian: { id: string; fullName: string; phone: string | null } | null }) {
  return (
    <Dialog open={shared.open && guardian !== null} onOpenChange={shared.onOpenChange}>
      {guardian ? <PhoneForm key={guardian.id} guardian={guardian} onClose={() => shared.onOpenChange(false)} onDone={shared.onDone} /> : null}
    </Dialog>
  )
}

function PhoneForm({ guardian, onClose, onDone }: { guardian: { id: string; fullName: string; phone: string | null }; onClose: () => void; onDone: (message: string) => void }) {
  const change = useChangeGuardianPhone()
  const [value, setValue] = useState("")
  const [error, setError] = useState<string | undefined>()
  const [serverError, setServerError] = useState<string | null>(null)
  const same = guardian.phone !== null && value.trim() !== "" && phoneKey(value) === phoneKey(guardian.phone)

  function submit(event: FormEvent) {
    event.preventDefault()
    setServerError(null)
    const parsed = parsePhone(value)
    if (!parsed.ok) return setError(parsed.error)
    if (same) return setError("This is already the number.")
    change.mutate(
      { id: guardian.id, phone: parsed.phone },
      {
        onSuccess: () => {
          onClose()
          onDone(`${guardian.fullName}'s phone number was changed and their sessions ended.`)
        },
        onError: (e) => setServerError(errorText(e, "Could not change the phone number.")),
      }
    )
  }

  return (
    <DialogContent showCloseButton={!change.isPending} className="sm:max-w-md">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PhoneIcon className="size-4" aria-hidden="true" />
            Change phone
          </DialogTitle>
          <DialogDescription>
            {guardian.fullName} · now {formatPhone(guardian.phone)}
          </DialogDescription>
        </DialogHeader>
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">The number is also the parent&apos;s login name. Their sessions end now and they sign in again with the new number. A number another guardian already has is refused.</p>
        <Field id="gd-phone" label="New phone number" required error={error}>
          <Input
            id="gd-phone"
            type="tel"
            value={value}
            onChange={(e) => {
              setValue(e.target.value)
              setError(undefined)
            }}
            maxLength={30}
            placeholder="077 123 4567"
            aria-invalid={error ? true : undefined}
            autoComplete="off"
          />
        </Field>
        <ServerError message={serverError} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={change.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={change.isPending || value.trim() === ""}>
            {change.isPending ? "Changing…" : "Change phone"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
