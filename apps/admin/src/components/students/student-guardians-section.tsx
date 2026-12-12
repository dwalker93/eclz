"use client"

import { useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { HeartHandshakeIcon, PlusIcon } from "lucide-react"

import {
  Field,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import {
  parseGuardianEdit,
  parseGuardianLink,
  parsePhone,
  type GuardianEditChange,
  type GuardianFormErrors,
} from "@/hooks/students/student-form"
import type { GuardianLinkInput, StudentDetail } from "@/hooks/students/types"
import { useGuardianActions } from "@/hooks/students/use-student-mutations"
import { ApiError } from "@/lib/api-client"
import { SectionTitle } from "@/components/students/section-title"

type Guardian = StudentDetail["guardians"][number]
const msg = (e: unknown) =>
  e instanceof ApiError ? e.message : "Something went wrong. Try again."

/** Parents of the student: add, edit, change phone, set primary, unlink. Each action is its own server call; the server's message is shown as it is. */
export function StudentGuardiansSection({
  studentId,
  guardians,
}: {
  studentId: string
  guardians: Guardian[]
}) {
  const actions = useGuardianActions(studentId)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = Object.values(actions).some((m) => m.isPending)

  async function run(fn: () => Promise<unknown>) {
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      setError(msg(e))
      return false
    }
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <SectionTitle
          icon={<HeartHandshakeIcon aria-hidden="true" />}
          title="Parents"
        />
        {!adding ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => setAdding(true)}
          >
            <PlusIcon data-icon="inline-start" aria-hidden="true" />
            Add
          </Button>
        ) : null}
      </div>
      {guardians.length === 0 && !adding ? (
        <p className="text-muted-foreground">No parent linked.</p>
      ) : null}
      <ul className="flex flex-col gap-3">
        {guardians.map((g) =>
          editing === g.id ? (
            <EditRow
              key={g.id}
              g={g}
              busy={busy}
              onCancel={() => setEditing(null)}
              onSave={async (change, phone) => {
                const ok = await run(async () => {
                  if (change.guardian)
                    await actions.editGuardian.mutateAsync({
                      guardianId: g.id,
                      ...change.guardian,
                    })
                  if (change.link)
                    await actions.editLink.mutateAsync({
                      guardianId: g.id,
                      ...change.link,
                    })
                  if (phone)
                    await actions.changePhone.mutateAsync({
                      guardianId: g.id,
                      phone,
                    })
                })
                if (ok) setEditing(null)
              }}
            />
          ) : (
            <li
              key={g.id}
              className="flex flex-col gap-1 rounded-lg border p-3"
            >
              <div className="flex justify-between gap-3">
                <span>
                  {g.fullName}
                  {g.relationship ? (
                    <span className="text-muted-foreground">
                      {" "}
                      · {g.relationship}
                    </span>
                  ) : null}
                  {g.isPrimary ? (
                    <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-xs">
                      Primary
                    </span>
                  ) : null}
                </span>
                <span className="font-mono text-muted-foreground">
                  {g.phone ?? "no phone"}
                </span>
              </div>
              {g.address ? (
                <p className="text-muted-foreground">{g.address}</p>
              ) : null}
              <div className="flex gap-3 text-xs">
                <button
                  type="button"
                  className="underline-offset-4 hover:underline"
                  disabled={busy}
                  onClick={() => setEditing(g.id)}
                >
                  Edit
                </button>
                {!g.isPrimary ? (
                  <button
                    type="button"
                    className="underline-offset-4 hover:underline"
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        actions.editLink.mutateAsync({
                          guardianId: g.id,
                          isPrimary: true,
                        })
                      )
                    }
                  >
                    Make primary
                  </button>
                ) : null}
                <button
                  type="button"
                  className="text-destructive underline-offset-4 hover:underline"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(`Unlink ${g.fullName} from this student?`)
                    )
                      void run(() => actions.unlink.mutateAsync(g.id))
                  }}
                >
                  Unlink
                </button>
              </div>
            </li>
          )
        )}
      </ul>
      {adding ? (
        <AddForm
          busy={busy}
          onCancel={() => setAdding(false)}
          onSave={async (input) => {
            if (await run(() => actions.link.mutateAsync(input)))
              setAdding(false)
          }}
        />
      ) : null}
      <ServerError message={error} />
    </section>
  )
}

function AddForm({
  busy,
  onCancel,
  onSave,
}: {
  busy: boolean
  onCancel: () => void
  onSave: (input: GuardianLinkInput) => Promise<void>
}) {
  const [f, setF] = useState({
    fullName: "",
    phone: "",
    relationship: "",
    address: "",
    primary: false,
  })
  const [errors, setErrors] = useState<GuardianFormErrors>({})
  return (
    <form
      noValidate
      className="flex flex-col gap-3 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault()
        const r = parseGuardianLink(f)
        if (!r.ok) return setErrors(r.errors)
        setErrors({})
        void onSave(r.input)
      }}
    >
      <Field id="ag-name" label="Name" required error={errors.fullName}>
        <Input
          id="ag-name"
          value={f.fullName}
          disabled={busy}
          onChange={(e) => setF({ ...f, fullName: e.target.value })}
        />
      </Field>
      <Field
        id="ag-phone"
        label="Phone"
        required
        error={errors.phone}
        hint="A number already on record links that parent."
      >
        <Input
          id="ag-phone"
          type="tel"
          value={f.phone}
          disabled={busy}
          onChange={(e) => setF({ ...f, phone: e.target.value })}
        />
      </Field>
      <Field
        id="ag-rel"
        label="Relationship"
        optional
        error={errors.relationship}
      >
        <Input
          id="ag-rel"
          value={f.relationship}
          disabled={busy}
          onChange={(e) => setF({ ...f, relationship: e.target.value })}
        />
      </Field>
      <Field
        id="ag-addr"
        label="Address"
        optional
        error={errors.address}
        hint="Needed when the student is below the guardian age."
      >
        <Input
          id="ag-addr"
          value={f.address}
          disabled={busy}
          onChange={(e) => setF({ ...f, address: e.target.value })}
        />
      </Field>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={f.primary}
          disabled={busy}
          onChange={(e) => setF({ ...f, primary: e.target.checked })}
        />
        Make primary
      </label>
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Add parent"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </form>
  )
}

function EditRow({
  g,
  busy,
  onCancel,
  onSave,
}: {
  g: Guardian
  busy: boolean
  onCancel: () => void
  onSave: (change: GuardianEditChange, phone: string | null) => Promise<void>
}) {
  // The guardian as it was when editing opened: a refresh of `g` meanwhile must not turn untouched fields into changes.
  const [base] = useState(g)
  const [f, setF] = useState({
    fullName: g.fullName,
    address: g.address ?? "",
    relationship: g.relationship ?? "",
    phone: g.phone ?? "",
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  return (
    <li>
      <form
        noValidate
        className="flex flex-col gap-3 rounded-lg border p-3"
        onSubmit={(e) => {
          e.preventDefault()
          const r = parseGuardianEdit(f, base)
          const errs: Record<string, string> = r.ok ? {} : { ...r.errors }
          let phone: string | null = null
          if (f.phone.trim() !== (base.phone ?? "")) {
            const p = parsePhone(f.phone)
            if (p.ok) phone = p.phone
            else errs.phone = p.error
          }
          setErrors(errs)
          if (!r.ok || Object.keys(errs).length > 0) return
          if (Object.keys(r.change).length === 0 && !phone) return onCancel()
          void onSave(r.change, phone)
        }}
      >
        <Field
          id={`eg-${g.id}-name`}
          label="Name"
          required
          error={errors.fullName}
        >
          <Input
            id={`eg-${g.id}-name`}
            value={f.fullName}
            disabled={busy}
            onChange={(e) => setF({ ...f, fullName: e.target.value })}
          />
        </Field>
        <Field
          id={`eg-${g.id}-phone`}
          label="Phone"
          required
          error={errors.phone}
        >
          <Input
            id={`eg-${g.id}-phone`}
            type="tel"
            value={f.phone}
            disabled={busy}
            onChange={(e) => setF({ ...f, phone: e.target.value })}
          />
        </Field>
        <Field
          id={`eg-${g.id}-rel`}
          label="Relationship"
          optional
          error={errors.relationship}
        >
          <Input
            id={`eg-${g.id}-rel`}
            value={f.relationship}
            disabled={busy}
            onChange={(e) => setF({ ...f, relationship: e.target.value })}
          />
        </Field>
        <Field
          id={`eg-${g.id}-addr`}
          label="Address"
          optional
          error={errors.address}
        >
          <Input
            id={`eg-${g.id}-addr`}
            value={f.address}
            disabled={busy}
            onChange={(e) => setF({ ...f, address: e.target.value })}
          />
        </Field>
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      </form>
    </li>
  )
}
