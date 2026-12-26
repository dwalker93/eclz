"use client"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"

import { useSavePaymentSettings } from "@/hooks/payment-settings/use-payment-settings"

export type SwitchRequest = { path: string; isActive: boolean; title: string; description: string; action: string; done: string }

/** Asks before a method or account is switched on or off. Mounted only while asking. */
export function SwitchConfirmDialog({ request, onClose, onSaved }: { request: SwitchRequest; onClose: () => void; onSaved: (message: string) => void }) {
  const save = useSavePaymentSettings()

  async function confirm() {
    if (save.isPending) return
    try {
      await save.mutateAsync({ path: request.path, method: "PATCH", body: { isActive: request.isActive } })
    } catch {
      return
    }
    onSaved(request.done)
  }

  return (
    <Dialog open onOpenChange={(next) => (next || save.isPending ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{request.title}</DialogTitle>
          <DialogDescription>{request.description}</DialogDescription>
        </DialogHeader>
        {save.error ? (
          <p role="alert" className="text-sm text-destructive">
            {save.error.message}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={confirm} disabled={save.isPending}>
            {save.isPending ? "Saving" : request.action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
