"use client"

import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"

import { acceptFor, UPLOAD_RULES, type UploadPurpose } from "@/lib/upload"

/** Picking a file. The chosen file is held by the form and sent when it is saved. */
export function FileField({
  id,
  label,
  purpose,
  error,
  disabled,
  onChange,
}: {
  id: string
  label: string
  purpose: UploadPurpose
  error?: string
  disabled?: boolean
  onChange: (file: File | null) => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="file"
        accept={acceptFor(purpose)}
        disabled={disabled}
        aria-invalid={error !== undefined}
        aria-describedby={`${id}-hint`}
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {UPLOAD_RULES[purpose].hint}
      </p>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  )
}
