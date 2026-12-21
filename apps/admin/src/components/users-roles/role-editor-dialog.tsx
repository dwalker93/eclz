"use client"

import { useMemo, useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Checkbox } from "@workspace/ui/components/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Textarea } from "@workspace/ui/components/textarea"
import { ShieldIcon } from "lucide-react"

import { Field, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import type { PermissionRow, RoleRow } from "@/hooks/users-roles/types"
import { useCreateRole, useUpdateRole } from "@/hooks/users-roles/use-users-roles-mutations"
import { DESCRIPTION_MAX, roleChanged, validateNewRole, validateRoleChange } from "@/hooks/users-roles/users-roles-form"
import type { RoleErrors } from "@/hooks/users-roles/users-roles-form"
import { groupPermissions } from "@/hooks/users-roles/users-roles-view"
import { ApiError } from "@/lib/api-client"

/**
 * Adding a custom role, or changing the description and permissions of one (`role` given). The name is fixed once the role exists, because roles are
 * found by name when they are given out. Built-in roles are never edited here. Changes take effect at once for everyone who holds the role.
 */
export function RoleEditorDialog({
  role,
  mode,
  roles,
  permissions,
  open,
  onOpenChange,
  onDone,
}: {
  mode: "create" | "edit"
  role: RoleRow | null
  roles: RoleRow[]
  permissions: PermissionRow[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: (message: string) => void
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open && (mode === "create" || role !== null)}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldIcon className="size-4" aria-hidden="true" />
            {mode === "create" ? "Add role" : "Edit role"}
          </DialogTitle>
          <DialogDescription>{mode === "create" ? "A custom role is a named set of permissions you can give to staff." : role?.name}</DialogDescription>
        </DialogHeader>
        {open ? (
          <RoleForm
            key={role?.id ?? "new"}
            mode={mode}
            role={role}
            taken={roles.map((r) => r.name)}
            permissions={permissions}
            onSaving={setSaving}
            onCancel={() => onOpenChange(false)}
            onDone={(message) => {
              onOpenChange(false)
              onDone(message)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function RoleForm({
  mode,
  role,
  taken,
  permissions,
  onSaving,
  onCancel,
  onDone,
}: {
  mode: "create" | "edit"
  role: RoleRow | null
  taken: string[]
  permissions: PermissionRow[]
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onDone: (message: string) => void
}) {
  const create = useCreateRole()
  const update = useUpdateRole()
  const [name, setName] = useState(role?.name ?? "")
  const [description, setDescription] = useState(role?.description ?? "")
  const [codes, setCodes] = useState<string[]>(role?.permissionCodes ?? [])
  const [errors, setErrors] = useState<RoleErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const saving = create.isPending || update.isPending
  const groups = useMemo(() => groupPermissions(permissions), [permissions])
  const unchanged = mode === "edit" && role !== null && !roleChanged(role, { description, codes })

  function toggle(code: string, on: boolean) {
    setCodes((all) => (on ? [...new Set([...all, code])] : all.filter((c) => c !== code)))
    setErrors({})
    setServerError(null)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setServerError(null)
    const fail = (e: unknown) => setServerError(e instanceof ApiError ? e.message : "Could not save the role.")
    if (mode === "create") {
      const checked = validateNewRole({ name, description, codes }, taken)
      if (checked.errors) return setErrors(checked.errors)
      setErrors({})
      onSaving(true)
      create.mutate(checked.body, { onSuccess: () => onDone(`The role ${checked.body.name} was added.`), onError: fail, onSettled: () => onSaving(false) })
      return
    }
    const checked = validateRoleChange({ description, codes })
    if (checked.errors) return setErrors(checked.errors)
    if (!role) return
    setErrors({})
    onSaving(true)
    update.mutate({ id: role.id, input: { ...checked.body, basePermissionCodes: [...new Set(role.permissionCodes)].sort() } }, { onSuccess: () => onDone(`The role ${role.name} was saved.`), onError: fail, onSettled: () => onSaving(false) })
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {mode === "create" ? (
        <Field id="role-name" label="Name" required error={errors.name} hint="Lower-case letters, digits and underscores, e.g. fee_clerk. It cannot be changed later.">
          <Input id="role-name" value={name} onChange={(e) => { setName(e.target.value); setErrors({}) }} maxLength={50} disabled={saving} aria-invalid={Boolean(errors.name)} autoComplete="off" />
        </Field>
      ) : null}
      <Field id="role-description" label="Description" optional error={errors.description} hint={`${description.trim().length} of ${DESCRIPTION_MAX} characters`}>
        <Textarea id="role-description" value={description} onChange={(e) => { setDescription(e.target.value); setErrors({}) }} rows={2} disabled={saving} aria-invalid={Boolean(errors.description)} />
      </Field>
      <fieldset className="flex flex-col gap-3" aria-describedby={errors.codes ? "role-codes-error" : undefined}>
        <legend className="text-sm font-medium">
          Permissions <span className="font-normal text-muted-foreground">({codes.length} chosen)</span>
        </legend>
        {groups.length === 0 ? <p className="text-sm text-muted-foreground">No permissions are defined yet.</p> : null}
        <div className="grid max-h-80 grid-cols-1 gap-4 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">
          {groups.map((g) => (
            <div key={g.area} className="flex flex-col gap-1.5">
              <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{g.label}</p>
              {g.permissions.map((p) => (
                <Label key={p.code} className="items-start gap-2 font-normal">
                  <Checkbox checked={codes.includes(p.code)} onCheckedChange={(v) => toggle(p.code, v === true)} disabled={saving} className="mt-0.5" />
                  <span className="flex min-w-0 flex-col">
                    <span className="font-mono text-xs">{p.code}</span>
                    {p.description ? <span className="text-xs text-muted-foreground">{p.description}</span> : null}
                  </span>
                </Label>
              ))}
            </div>
          ))}
        </div>
        {errors.codes ? (
          <p id="role-codes-error" role="alert" className="text-sm text-destructive">
            {errors.codes}
          </p>
        ) : null}
      </fieldset>
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || unchanged}>
          {saving ? "Saving…" : mode === "create" ? "Add role" : "Save role"}
        </Button>
      </DialogFooter>
    </form>
  )
}
