"use client"

import { useRef, useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { PencilIcon, UserRoundIcon } from "lucide-react"

import {
  Field,
  SelectField,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { OrganizationDayStatus } from "@/components/organization/organization-day-gate"
import {
  dayBlocksSubmit,
  useOrganizationDay,
} from "@/hooks/organization/use-organization-day"
import {
  parseProfileEdit,
  profileFormFrom,
  type ProfileFormErrors,
  type ProfileFormState,
} from "@/hooks/students/student-form"
import type { StudentDetail } from "@/hooks/students/types"
import { useUpdateStudent } from "@/hooks/students/use-student-mutations"
import { ApiError } from "@/lib/api-client"
import {
  formatDisplayDate,
  STATUS_LABELS,
  type StudentStatus,
} from "@/lib/students-data"
import { SectionTitle } from "@/components/students/section-title"

function ProfileField({
  label,
  value,
}: {
  label: string
  value: string | null
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="text-sm">{value || "Not recorded"}</dd>
    </div>
  )
}
/** The student's own details. Only changed fields are sent; the server's guardian-age message is shown as it is. */
export function StudentProfileSection({
  student,
}: {
  student: StudentDetail["student"]
}) {
  const [editing, setEditing] = useState(false)
  if (editing)
    return (
      <EditForm
        key={student.id}
        student={student}
        onDone={() => setEditing(false)}
      />
    )

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <SectionTitle
          icon={<UserRoundIcon aria-hidden="true" />}
          title="Profile & contact"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setEditing(true)}
        >
          <PencilIcon data-icon="inline-start" aria-hidden="true" />
          Edit
        </Button>
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
        <ProfileField
          label="Date of birth"
          value={
            student.dateOfBirth ? formatDisplayDate(student.dateOfBirth) : null
          }
        />
        <ProfileField label="Gender" value={student.gender} />
        <ProfileField label="School" value={student.schoolName} />
        <ProfileField label="NIC" value={student.nic} />
        <ProfileField label="Contact phone" value={student.contactPhone} />
        <ProfileField label="Contact email" value={student.contactEmail} />
      </dl>
    </section>
  )
}

function EditForm({
  student,
  onDone,
}: {
  student: StudentDetail["student"]
  onDone: () => void
}) {
  const update = useUpdateStudent(student.id)
  // The date the form is checked against is the organization's; nothing is saved before it is known.
  const day = useOrganizationDay()
  const submitting = useRef(false)
  // The record as it was when editing opened: a refresh of `student` meanwhile must not turn untouched fields into changes.
  const [base] = useState(student)
  const [form, setForm] = useState<ProfileFormState>(() =>
    profileFormFrom(student)
  )
  const [errors, setErrors] = useState<ProfileFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const saving = update.isPending
  const set = (k: keyof ProfileFormState, v: string) =>
    setForm((f) => ({ ...f, [k]: v }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (submitting.current || day.today === null) return
    const parsed = parseProfileEdit(form, base, day.today)
    if (!parsed.ok) return setErrors(parsed.errors)
    setErrors({})
    if (Object.keys(parsed.input).length === 0) return onDone()
    if (
      parsed.input.status &&
      !window.confirm(
        `Change the status to ${STATUS_LABELS[parsed.input.status]}?`
      )
    )
      return
    submitting.current = true
    setServerError(null)
    try {
      await update.mutateAsync(parsed.input)
      onDone()
    } catch (err) {
      setServerError(
        err instanceof ApiError ? err.message : "Could not save. Try again."
      )
    } finally {
      submitting.current = false
    }
  }

  const text = (
    k: keyof ProfileFormState,
    label: string,
    optional = true,
    type = "text"
  ) => (
    <Field
      id={`sp-${k}`}
      label={label}
      optional={optional}
      required={!optional}
      error={errors[k]}
    >
      <Input
        id={`sp-${k}`}
        type={type}
        value={form[k]}
        disabled={saving}
        aria-invalid={Boolean(errors[k])}
        onChange={(e) => set(k, e.target.value)}
      />
    </Field>
  )
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3">
      <SectionTitle
        icon={<UserRoundIcon aria-hidden="true" />}
        title="Edit profile"
      />
      {text("fullName", "Full name", false)}
      {text("dateOfBirth", "Date of birth", false, "date")}
      {text("gender", "Gender")}
      {text("schoolName", "School")}
      {text("nic", "NIC")}
      {text("contactPhone", "Contact phone", true, "tel")}
      {text("contactEmail", "Contact email", true, "email")}
      <Field id="sp-status" label="Status">
        <SelectField
          id="sp-status"
          value={form.status}
          disabled={saving}
          options={(Object.keys(STATUS_LABELS) as StudentStatus[]).map((s) => ({
            value: s,
            label: STATUS_LABELS[s],
          }))}
          onChange={(v) => set("status", v)}
        />
      </Field>
      <ServerError message={serverError} />
      <OrganizationDayStatus day={day} />
      <div className="flex gap-2">
        <Button type="submit" disabled={saving || dayBlocksSubmit(day)}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={onDone}
        >
          Cancel
        </Button>
      </div>
    </form>
  )
}
