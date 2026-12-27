"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Checkbox } from "@workspace/ui/components/checkbox"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Textarea } from "@workspace/ui/components/textarea"

import {
  accessChoices,
  createContentBody,
  creatableKinds,
  DESCRIPTION_MAX,
  editForm,
  LINK_MAX,
  newContentForm,
  TITLE_MAX,
  updateContentBody,
  validateContent,
  type ContentErrors,
  type ContentForm,
} from "@/hooks/content/content-form"
import { FileField } from "@/components/files/file-field"
import { accessLabels, kindLabels } from "@/hooks/content/content-view"
import type { ContentDetail, ContentKind, ContentOptions } from "@/hooks/content/types"
import { useCreateContent, useUpdateContent } from "@/hooks/content/use-content"
import { rememberingUploader } from "@/lib/upload"

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  options: ContentOptions
  /** The item being edited; absent when adding one. */
  item?: ContentDetail
  onSaved: (message: string, id: string) => void
}

export function ContentFormDialog({ open, onOpenChange, ...rest }: Props) {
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
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>{rest.item ? "Edit content" : "Add content"}</DialogTitle>
          <DialogDescription>
            {rest.item
              ? "The lecturer, kind and access type are fixed once an item is made."
              : "New items start as drafts. Students see them after you publish."}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <Fields {...rest} saving={saving} onSaving={setSaving} onClose={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function FieldError({ text }: { text?: string }) {
  return text ? <p className="text-xs text-destructive">{text}</p> : null
}

function Pick({
  id,
  label,
  value,
  options,
  disabled,
  error,
  onChange,
}: {
  id: string
  label: string
  value: string
  options: { value: string; label: string }[]
  disabled: boolean
  error?: string
  onChange: (value: string) => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select items={options} value={value} onValueChange={(v) => onChange(v ?? "")} disabled={disabled}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldError text={error} />
    </div>
  )
}

function Fields({
  options,
  item,
  saving,
  onSaving,
  onClose,
  onSaved,
}: Omit<Props, "open" | "onOpenChange"> & {
  saving: boolean
  onSaving: (saving: boolean) => void
  onClose: () => void
}) {
  // The item as it was when the dialog opened, so a re-read in the background does not change what counts as edited.
  const [was] = useState(item)
  const [form, setForm] = useState<ContentForm>(() => (was ? editForm(was) : newContentForm))
  const [tried, setTried] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [upload] = useState(() => rememberingUploader("content"))
  const create = useCreateContent()
  const update = useUpdateContent()
  const mode = was ? "edit" : "create"
  const errors: ContentErrors = validateContent(form, mode, !options.allBranches)
  const shown: ContentErrors = tried ? errors : {}

  function set<K extends keyof ContentForm>(key: K, value: ContentForm[K]) {
    setForm((p) => ({ ...p, [key]: value }))
    setServerError(null)
  }

  function setKind(kind: ContentKind) {
    setForm((p) => {
      const choices = accessChoices(kind, options.storeOn)
      // The file input is emptied when it is hidden, so a chosen file is dropped with it.
      return { ...p, kind, file: kind === p.kind ? p.file : null, accessType: choices.includes(p.accessType) ? p.accessType : (choices[0] ?? p.accessType) }
    })
    setServerError(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    if (saving || Object.keys(errors).length > 0) return
    onSaving(true)
    try {
      if (was) {
        const body = updateContentBody(form, was)
        if (Object.keys(body).length > 0) await update.mutateAsync({ id: was.id, body })
        onSaved("Changes saved.", was.id)
      } else {
        const fileId = form.kind === "file" && form.file ? await upload(form.file) : undefined
        const { item: made } = await create.mutateAsync(createContentBody(form, fileId))
        onSaved(`“${made.title}” added as a draft.`, made.id)
      }
      onSaving(false)
      onClose()
    } catch (error) {
      setServerError(error instanceof Error ? error.message : "Could not save.")
      onSaving(false)
    }
  }

  const kinds = creatableKinds.filter((k) => accessChoices(k, options.storeOn).length > 0)

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <fieldset disabled={saving} className="contents">
        {was ? null : (
          <>
            <Pick
              id="content-lecturer"
              label="Lecturer"
              value={form.lecturerId}
              options={options.lecturers.map((l) => ({ value: l.id, label: l.name }))}
              disabled={saving}
              error={shown.lecturerId}
              onChange={(v) => set("lecturerId", v)}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Pick
                id="content-kind"
                label="Kind"
                value={form.kind}
                options={kinds.map((k) => ({ value: k, label: kindLabels[k] }))}
                disabled={saving}
                onChange={(v) => setKind(v as ContentKind)}
              />
              <Pick
                id="content-access"
                label="Access"
                value={form.accessType}
                options={accessChoices(form.kind, options.storeOn).map((a) => ({ value: a, label: accessLabels[a] }))}
                disabled={saving}
                onChange={(v) => set("accessType", v as ContentForm["accessType"])}
              />
            </div>
          </>
        )}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="content-title">Title</Label>
          <Input
            id="content-title"
            value={form.title}
            maxLength={TITLE_MAX}
            onChange={(e) => set("title", e.target.value)}
            aria-invalid={shown.title !== undefined}
          />
          <FieldError text={shown.title} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="content-description">Description (optional)</Label>
          <Textarea
            id="content-description"
            value={form.description}
            maxLength={DESCRIPTION_MAX}
            onChange={(e) => set("description", e.target.value)}
            aria-invalid={shown.description !== undefined}
          />
          <FieldError text={shown.description} />
        </div>

        {form.kind === "recording" ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="content-link">Recording link</Label>
            <Input
              id="content-link"
              type="url"
              value={form.link}
              maxLength={LINK_MAX}
              placeholder="https://"
              onChange={(e) => set("link", e.target.value)}
              aria-invalid={shown.link !== undefined}
            />
            <FieldError text={shown.link} />
          </div>
        ) : null}

        {!was && form.kind === "file" ? (
          <FileField
            id="content-file"
            label="File"
            purpose="content"
            disabled={saving}
            error={shown.file}
            onChange={(file) => set("file", file)}
          />
        ) : null}

        {form.accessType === "paid" ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="content-price">Price (LKR)</Label>
            <Input
              id="content-price"
              inputMode="decimal"
              value={form.price}
              onChange={(e) => set("price", e.target.value)}
              aria-invalid={shown.price !== undefined}
            />
            <FieldError text={shown.price} />
          </div>
        ) : null}

        {was ? null : (
          <div role="group" aria-labelledby="content-branches" className="flex flex-col gap-2">
            <p id="content-branches" className="text-sm font-medium">
              Listed in branches
              {form.accessType === "course" && options.allBranches ? " (optional)" : ""}
            </p>
            {options.branches.map((b) => (
              <label key={b.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={form.branchIds.includes(b.id)}
                  disabled={saving}
                  onCheckedChange={(on) =>
                    set("branchIds", on ? [...form.branchIds, b.id] : form.branchIds.filter((x) => x !== b.id))
                  }
                />
                {b.name}
              </label>
            ))}
            <p className="text-xs text-muted-foreground">A branch can’t be removed after it is added.</p>
            <FieldError text={shown.branchIds} />
          </div>
        )}
      </fieldset>

      {serverError ? (
        <p role="alert" className="text-sm text-destructive">
          {serverError}
        </p>
      ) : null}

      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : was ? "Save changes" : "Add draft"}
        </Button>
      </DialogFooter>
    </form>
  )
}
