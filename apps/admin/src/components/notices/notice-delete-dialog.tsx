"use client"

import { useEffect, useRef } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"

import type { NoticeRow } from "@/hooks/notices/types"
import { useRemoveNotice } from "@/hooks/notices/use-notices"
import { ApiError } from "@/lib/api-client"

type NoticeDeleteDialogProps = {
  notice: NoticeRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted: (message: string) => void
}

export function NoticeDeleteDialog({ notice, open, onOpenChange, onDeleted }: NoticeDeleteDialogProps) {
  const remove = useRemoveNotice()
  const sending = useRef(false)

  useEffect(() => {
    if (open) remove.reset()
    // Only opening clears an earlier failure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  async function confirm() {
    if (!notice || sending.current) return
    sending.current = true
    try {
      await remove.mutateAsync(notice.id)
      onOpenChange(false)
      onDeleted("Notice deleted.")
    } catch (e) {
      // Someone else removed it first: what was asked for is done.
      if (e instanceof ApiError && e.code === "not_found") {
        onOpenChange(false)
        onDeleted("The notice had already been deleted.")
      }
    } finally {
      sending.current = false
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (remove.isPending ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete this notice?</DialogTitle>
          <DialogDescription>
            “{notice?.title}” is removed for everyone and cannot be brought back. The audit log keeps what it said.
          </DialogDescription>
        </DialogHeader>
        {remove.error ? (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {remove.error.message}
          </div>
        ) : null}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={remove.isPending}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={remove.isPending}>
            {remove.isPending ? "Deleting" : "Delete notice"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
