"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { ShieldPlusIcon } from "lucide-react"

import { Field, SelectField, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { useBranches } from "@/hooks/branches/use-branches"
import type { RoleRow, UserAssignment } from "@/hooks/users-roles/types"
import { useAssignRole } from "@/hooks/users-roles/use-users-roles-mutations"
import { pickedRole, validateAssign } from "@/hooks/users-roles/users-roles-form"
import type { AssignErrors, PickedRole } from "@/hooks/users-roles/users-roles-form"
import { ALL_BRANCHES, assignableRoles } from "@/hooks/users-roles/users-roles-view"
import { ApiError } from "@/lib/api-client"

/**
 * Giving a user a role for one branch or for all branches. The lecturer role is offered only to a user with a lecturer record (and needs the lecturer
 * portal on); the root administrator role is always for all branches. Giving a role twice changes nothing. Audited by the server.
 */
export function AssignRoleDialog({
  user,
  roles,
  assignments,
  hasLecturerRecord,
  open,
  onOpenChange,
  onDone,
}: {
  user: { id: string; name: string } | null
  roles: RoleRow[]
  assignments: Pick<UserAssignment, "role" | "branchId">[]
  hasLecturerRecord: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: (message: string) => void
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open && user !== null}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldPlusIcon className="size-4" aria-hidden="true" />
            Give a role
          </DialogTitle>
          <DialogDescription>{user?.name}</DialogDescription>
        </DialogHeader>
        {open && user ? (
          <AssignForm
            key={user.id}
            user={user}
            roles={assignableRoles(roles, hasLecturerRecord)}
            assignments={assignments}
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

function AssignForm({
  user,
  roles,
  assignments,
  onSaving,
  onCancel,
  onDone,
}: {
  user: { id: string; name: string }
  roles: RoleRow[]
  assignments: Pick<UserAssignment, "role" | "branchId">[]
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onDone: (message: string) => void
}) {
  const assign = useAssignRole()
  const branches = useBranches()
  const [picked, setPicked] = useState<PickedRole | null>(null)
  const [branch, setBranch] = useState(ALL_BRANCHES)
  const [errors, setErrors] = useState<AssignErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const saving = assign.isPending
  const { current, replaced } = pickedRole(picked, roles)
  const roleName = current?.name ?? ""
  const roleError = replaced ? "That role was changed or removed since you chose it. Choose it again." : errors.roleName
  const root = roleName === "root_admin"
  const branchOptions = [{ value: ALL_BRANCHES, label: "All branches" }, ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))]

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const checked = validateAssign({ roleName, branch: root ? ALL_BRANCHES : branch }, user.id, assignments.map((a) => ({ role: a.role, branchId: a.branchId })))
    if (checked.errors || !current) {
      setErrors(checked.errors ?? {})
      return
    }
    setErrors({})
    setServerError(null)
    onSaving(true)
    assign.mutate({ ...checked.body, roleId: current.id }, {
      onSuccess: (r) => onDone(r.created ? `${roleName} was given to ${user.name || "the user"}.` : `${user.name || "The user"} already had ${roleName} there.`),
      onError: (e) => setServerError(e instanceof ApiError ? e.message : "Could not give the role."),
      onSettled: () => onSaving(false),
    })
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <Field id="assign-role" label="Role" required error={roleError}>
        <SelectField
          id="assign-role"
          value={roleName}
          placeholder="Choose a role"
          invalid={Boolean(roleError)}
          disabled={saving}
          options={roles.map((r) => ({ value: r.name, label: r.name }))}
          onChange={(v) => {
            const chosen = roles.find((r) => r.name === v)
            setPicked(chosen ? { id: chosen.id, name: chosen.name } : null)
            setErrors({})
          }}
        />
      </Field>
      <Field id="assign-branch" label="Branch" required error={errors.branch} hint={root ? "The root administrator role is for all branches." : "Permissions apply in this branch only."}>
        <SelectField
          id="assign-branch"
          value={root ? ALL_BRANCHES : branch}
          invalid={Boolean(errors.branch)}
          disabled={saving || root || branches.isPending}
          options={branchOptions}
          onChange={(v) => {
            setBranch(v)
            setErrors({})
          }}
        />
      </Field>
      {branches.isError ? (
        <p role="alert" className="text-sm text-destructive">
          The branches could not be loaded, so only all branches can be chosen.
        </p>
      ) : null}
      <ServerError message={serverError} />
      <DialogFooterButtons saving={saving} onCancel={onCancel} />
    </form>
  )
}

function DialogFooterButtons({ saving, onCancel }: { saving: boolean; onCancel: () => void }) {
  return (
    <DialogFooter>
      <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
        Cancel
      </Button>
      <Button type="submit" disabled={saving}>
        {saving ? "Saving…" : "Give role"}
      </Button>
    </DialogFooter>
  )
}
