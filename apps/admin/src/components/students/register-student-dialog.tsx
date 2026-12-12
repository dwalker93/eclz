"use client"

import { useRef, useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { PlusIcon, Trash2Icon, UserPlusIcon } from "lucide-react"

import {
  Field,
  SelectField,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { useBranches } from "@/hooks/branches/use-branches"
import { OrganizationDayStatus } from "@/components/organization/organization-day-gate"
import { useOrganization } from "@/hooks/organization/use-organization"
import {
  dayBlocksSubmit,
  useOrganizationDay,
} from "@/hooks/organization/use-organization-day"
import { guardianAdvice, guardianNeed } from "@/hooks/students/guardian-age"
import { useGradeLevels } from "@/hooks/grade-levels/use-grade-levels"
import {
  emptyGuardianRow,
  emptyRegisterForm,
  MAX_GUARDIANS,
  parseRegisterForm,
  type RegisterFormErrors,
  type RegisterFormState,
} from "@/hooks/students/student-form"
import { useRegisterStudent } from "@/hooks/students/use-student-mutations"
import { ApiError } from "@/lib/api-client"

/** Registers a student in one scrolling form. The server decides the guardian rule (age), so its message is shown here as it is. */
export function RegisterStudentDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called with the new student's id and a note about parents that were already on record. */
  onCreated: (studentId: string, note: string | null) => void
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlusIcon className="size-4" aria-hidden="true" />
            Add student
          </DialogTitle>
          <DialogDescription>
            Register a student in a branch, with a grade, a login and parents if
            known. Students below the guardian age need a parent.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <Form
            setSaving={setSaving}
            saving={saving}
            onCancel={() => onOpenChange(false)}
            onCreated={onCreated}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function Form({
  saving,
  setSaving,
  onCancel,
  onCreated,
}: {
  saving: boolean
  setSaving: (v: boolean) => void
  onCancel: () => void
  onCreated: (id: string, note: string | null) => void
}) {
  const branches = useBranches()
  const grades = useGradeLevels()
  const register = useRegisterStudent()
  // The date the form is checked against is the organization's; nothing is submitted before it is known.
  const day = useOrganizationDay()
  // The guardian rule's age comes from the organization's settings. What is shown here only explains it; the server decides.
  const limit = useOrganization().data?.guardianRequiredBelowAge
  const adviceFor = (dob: string) =>
    limit === undefined || day.today === null
      ? undefined
      : guardianAdvice(guardianNeed(dob, day.today, limit), limit)
  const submitting = useRef(false)
  const nextKey = useRef(1)
  const [form, setForm] = useState<RegisterFormState>(() => emptyRegisterForm())
  const [errors, setErrors] = useState<RegisterFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)

  const branchList = branches.data?.filter((b) => b.isActive) ?? []
  // Only one branch to choose from: it is chosen already.
  const branchId =
    form.branchId || (branchList.length === 1 ? branchList[0]!.id : "")
  const set = <K extends keyof RegisterFormState>(
    k: K,
    v: RegisterFormState[K]
  ) => setForm((f) => ({ ...f, [k]: v }))
  const setGuardian = (
    key: number,
    patch: Partial<RegisterFormState["guardians"][number]>
  ) =>
    setForm((f) => ({
      ...f,
      guardians: f.guardians.map((g) =>
        g.key === key ? { ...g, ...patch } : g
      ),
    }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (submitting.current || day.today === null) return
    const parsed = parseRegisterForm({ ...form, branchId }, day.today)
    if (!parsed.ok) {
      setErrors(parsed.errors)
      return
    }
    setErrors({})
    setServerError(null)
    submitting.current = true
    setSaving(true)
    try {
      const r = await register.mutateAsync(parsed.input)
      const known = r.guardians.filter((g) => !g.created).length
      // Free the dialog before handing over, so it is usable when it is opened again.
      submitting.current = false
      setSaving(false)
      onCreated(
        r.student.id,
        known > 0
          ? `${known === 1 ? "A parent" : `${known} parents`} already on record ${known === 1 ? "was" : "were"} linked, not duplicated.`
          : null
      )
    } catch (err) {
      setServerError(
        err instanceof ApiError
          ? err.message
          : "Could not add the student. Try again."
      )
      submitting.current = false
      setSaving(false)
    }
  }

  const primaryKey = form.primaryKey ?? form.guardians[0]?.key ?? null

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="rs-branch" label="Branch" required error={errors.branchId}>
          <SelectField
            id="rs-branch"
            value={branchId}
            placeholder={branches.isPending ? "Loading…" : "Choose a branch"}
            disabled={saving || branches.isPending}
            invalid={Boolean(errors.branchId)}
            options={branchList.map((b) => ({ value: b.id, label: b.name }))}
            onChange={(v) => set("branchId", v)}
          />
        </Field>
        <Field id="rs-grade" label="Grade" optional hint="Starts today.">
          <SelectField
            id="rs-grade"
            value={form.gradeLevelId}
            placeholder="No grade yet"
            disabled={saving || grades.isPending}
            options={[
              { value: "", label: "No grade yet" },
              ...(grades.data ?? []).map((g) => ({
                value: g.id,
                label: g.name,
              })),
            ]}
            onChange={(v) => set("gradeLevelId", v)}
          />
        </Field>
        <Field id="rs-name" label="Full name" required error={errors.fullName}>
          <Input
            id="rs-name"
            value={form.fullName}
            disabled={saving}
            aria-invalid={Boolean(errors.fullName)}
            onChange={(e) => set("fullName", e.target.value)}
          />
        </Field>
        <Field
          id="rs-dob"
          label="Date of birth"
          required
          error={errors.dateOfBirth}
          hint={adviceFor(form.dateOfBirth)}
        >
          <Input
            id="rs-dob"
            type="date"
            value={form.dateOfBirth}
            disabled={saving}
            aria-invalid={Boolean(errors.dateOfBirth)}
            onChange={(e) => set("dateOfBirth", e.target.value)}
          />
        </Field>
        <Field id="rs-gender" label="Gender" optional error={errors.gender}>
          <Input
            id="rs-gender"
            value={form.gender}
            disabled={saving}
            onChange={(e) => set("gender", e.target.value)}
          />
        </Field>
        <Field id="rs-school" label="School" optional error={errors.schoolName}>
          <Input
            id="rs-school"
            value={form.schoolName}
            disabled={saving}
            onChange={(e) => set("schoolName", e.target.value)}
          />
        </Field>
        <Field id="rs-nic" label="NIC" optional error={errors.nic}>
          <Input
            id="rs-nic"
            value={form.nic}
            disabled={saving}
            onChange={(e) => set("nic", e.target.value)}
          />
        </Field>
        <Field
          id="rs-phone"
          label="Contact phone"
          optional
          error={errors.contactPhone}
        >
          <Input
            id="rs-phone"
            type="tel"
            value={form.contactPhone}
            disabled={saving}
            onChange={(e) => set("contactPhone", e.target.value)}
          />
        </Field>
        <Field
          id="rs-email"
          label="Contact email"
          optional
          error={errors.contactEmail}
        >
          <Input
            id="rs-email"
            type="email"
            value={form.contactEmail}
            disabled={saving}
            onChange={(e) => set("contactEmail", e.target.value)}
          />
        </Field>
      </div>

      <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">Parents</legend>
        {form.guardians.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            None added. A parent is needed if the student is below{" "}
            {limit === undefined ? "the guardian age" : `age ${limit}`}.
          </p>
        ) : null}
        {form.guardians.map((g, i) => {
          const e = errors.guardians?.[g.key] ?? {}
          return (
            <div
              key={g.key}
              className="flex flex-col gap-3 rounded-md border p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">Parent {i + 1}</span>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-sm">
                    <input
                      type="radio"
                      name="rs-primary"
                      checked={primaryKey === g.key}
                      disabled={saving}
                      onChange={() => set("primaryKey", g.key)}
                    />
                    Primary
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove parent ${i + 1}`}
                    disabled={saving}
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        guardians: f.guardians.filter((x) => x.key !== g.key),
                        primaryKey:
                          f.primaryKey === g.key ? null : f.primaryKey,
                      }))
                    }
                  >
                    <Trash2Icon aria-hidden="true" />
                  </Button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  id={`rs-g${g.key}-name`}
                  label="Name"
                  required
                  error={e.fullName}
                >
                  <Input
                    id={`rs-g${g.key}-name`}
                    value={g.fullName}
                    disabled={saving}
                    aria-invalid={Boolean(e.fullName)}
                    onChange={(ev) =>
                      setGuardian(g.key, { fullName: ev.target.value })
                    }
                  />
                </Field>
                <Field
                  id={`rs-g${g.key}-phone`}
                  label="Phone"
                  required
                  error={e.phone}
                  hint="A number already on record links that parent."
                >
                  <Input
                    id={`rs-g${g.key}-phone`}
                    type="tel"
                    value={g.phone}
                    disabled={saving}
                    aria-invalid={Boolean(e.phone)}
                    onChange={(ev) =>
                      setGuardian(g.key, { phone: ev.target.value })
                    }
                  />
                </Field>
                <Field
                  id={`rs-g${g.key}-rel`}
                  label="Relationship"
                  optional
                  error={e.relationship}
                >
                  <Input
                    id={`rs-g${g.key}-rel`}
                    value={g.relationship}
                    disabled={saving}
                    onChange={(ev) =>
                      setGuardian(g.key, { relationship: ev.target.value })
                    }
                  />
                </Field>
                <Field
                  id={`rs-g${g.key}-addr`}
                  label="Address"
                  optional
                  error={e.address}
                  hint={
                    limit === undefined
                      ? "Needed when the student is below the guardian age."
                      : `Needed when the student is below age ${limit}.`
                  }
                >
                  <Input
                    id={`rs-g${g.key}-addr`}
                    value={g.address}
                    disabled={saving}
                    onChange={(ev) =>
                      setGuardian(g.key, { address: ev.target.value })
                    }
                  />
                </Field>
              </div>
            </div>
          )
        })}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          disabled={saving || form.guardians.length >= MAX_GUARDIANS}
          onClick={() =>
            setForm((f) => ({
              ...f,
              guardians: [...f.guardians, emptyGuardianRow(nextKey.current++)],
            }))
          }
        >
          <PlusIcon data-icon="inline-start" aria-hidden="true" />
          Add a parent
        </Button>
      </fieldset>

      <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">Sign-in</legend>
        <div className="flex items-center gap-2">
          <input
            id="rs-login"
            type="checkbox"
            checked={form.giveLogin}
            disabled={saving}
            onChange={(e) => set("giveLogin", e.target.checked)}
          />
          <Label htmlFor="rs-login">
            Give the student a login (a temporary password is issued from the
            student's page)
          </Label>
        </div>
        {form.giveLogin ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              id="rs-lemail"
              label="Login email"
              optional
              error={errors.loginEmail}
            >
              <Input
                id="rs-lemail"
                type="email"
                autoComplete="off"
                value={form.loginEmail}
                disabled={saving}
                onChange={(e) => set("loginEmail", e.target.value)}
              />
            </Field>
            <Field
              id="rs-luser"
              label="Username"
              optional
              error={errors.loginUsername}
              hint="3 to 60 characters."
            >
              <Input
                id="rs-luser"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={form.loginUsername}
                disabled={saving}
                onChange={(e) => set("loginUsername", e.target.value)}
              />
            </Field>
            {errors.login ? (
              <p
                role="alert"
                className="text-xs text-destructive sm:col-span-2"
              >
                {errors.login}
              </p>
            ) : null}
          </div>
        ) : null}
      </fieldset>

      <ServerError message={serverError} />
      <OrganizationDayStatus day={day} />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={saving || dayBlocksSubmit(day)}>
          {saving ? "Adding…" : "Add student"}
        </Button>
      </DialogFooter>
    </form>
  )
}
