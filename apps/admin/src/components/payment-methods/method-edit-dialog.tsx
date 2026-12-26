"use client"

import { useState, type FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"

import type { PaymentMethodRow } from "@/hooks/payment-settings/types"
import { useSavePaymentSettings } from "@/hooks/payment-settings/use-payment-settings"

type Props = { method: PaymentMethodRow; onClose: () => void; onSaved: (message: string) => void }

/** Renames a method. Mounted only while open. */
export function MethodEditDialog({ method, onClose, onSaved }: Props) {
  const save = useSavePaymentSettings()
  const [label, setLabel] = useState(method.label)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (save.isPending) return
    const next = label.trim()
    if (!next) return setError("A name is needed.")
    if (next === method.label) return onClose()
    try {
      await save.mutateAsync({ path: `/admin/payment-methods/${method.id}`, method: "PATCH", body: { label: next } })
    } catch (e) {
      return setError(e instanceof Error ? e.message : "Could not save the name.")
    }
    onSaved(`Renamed to ${next}.`)
  }

  return (
    <Dialog open onOpenChange={(next) => (next || save.isPending ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename payment method</DialogTitle>
          <DialogDescription>The new name also shows on earlier payments and receipts.</DialogDescription>
        </DialogHeader>
        <form id="method-form" className="flex flex-col gap-1.5" onSubmit={submit} noValidate>
          <Label htmlFor="method-label">Name</Label>
          <Input
            id="method-label"
            value={label}
            maxLength={60}
            onChange={(event) => {
              setError(null)
              setLabel(event.target.value)
            }}
            aria-invalid={error ? true : undefined}
          />
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="method-form" disabled={save.isPending}>
            {save.isPending ? "Saving" : "Save name"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
