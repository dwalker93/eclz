"use client"

import { useEffect, useState } from "react"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"

import { money } from "@/hooks/payouts/payout-view"
import { saleBranches, STUDENT_SEARCH_MIN } from "@/hooks/purchases/purchase-view"
import type { SaleOptions, SaleResult, SaleStudent } from "@/hooks/purchases/types"
import { useSaleStudents, useSell } from "@/hooks/purchases/use-purchases"

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  options: SaleOptions
  onSold: (result: SaleResult) => void
}

export function PurchaseSaleDialog({ open, onOpenChange, ...rest }: Props) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Sell an item</DialogTitle>
          <DialogDescription>
            Creates a pending purchase and its invoice. Take the money on the Payments screen.
          </DialogDescription>
        </DialogHeader>
        {open ? <Fields {...rest} saving={saving} onSaving={setSaving} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function Fields({
  options,
  saving,
  onSaving,
  onClose,
  onSold,
}: Omit<Props, "open" | "onOpenChange"> & {
  saving: boolean
  onSaving: (saving: boolean) => void
  onClose: () => void
}) {
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [student, setStudent] = useState<SaleStudent | null>(null)
  const [contentId, setContentId] = useState("")
  const [branchId, setBranchId] = useState("")
  const [serverError, setServerError] = useState<string | null>(null)
  const students = useSaleStudents(search)
  const sell = useSell()

  useEffect(() => {
    const t = window.setTimeout(() => setSearch(input.trim()), 300)
    return () => window.clearTimeout(t)
  }, [input])

  const item = options.items.find((i) => i.id === contentId)
  const branches = saleBranches(item, options.branches)
  // One possible branch needs no choosing.
  const branch = branches.length === 1 ? branches[0]!.id : branches.some((b) => b.id === branchId) ? branchId : ""
  const ready = student !== null && item !== undefined && branch !== ""
  const itemChoices = options.items.map((i) => ({ value: i.id, label: `${i.title} · ${money(i.price)}` }))
  const branchChoices = branches.map((b) => ({ value: b.id, label: b.name }))

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || !ready) return
    setServerError(null)
    onSaving(true)
    try {
      const result = await sell.mutateAsync({ studentId: student.id, contentId, branchId: branch })
      onSaving(false)
      onClose()
      onSold(result)
    } catch (error) {
      setServerError(error instanceof Error ? error.message : "Could not create the purchase.")
      onSaving(false)
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <fieldset disabled={saving} className="contents">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sale-student">Student</Label>
          {student ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm">
              <span>
                {student.name} <span className="text-muted-foreground">{student.studentNo}</span>
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setStudent(null)}>
                Change
              </Button>
            </div>
          ) : (
            <>
              <Input
                id="sale-student"
                type="search"
                value={input}
                maxLength={100}
                placeholder="Name or student number"
                autoComplete="off"
                onChange={(e) => setInput(e.target.value)}
              />
              {students.isError ? (
                <p role="alert" className="text-xs text-destructive">
                  {students.error.message}
                </p>
              ) : null}
              {students.data && search.length >= STUDENT_SEARCH_MIN ? (
                students.data.students.length ? (
                  <ul aria-label="Matching students" className="max-h-44 divide-y overflow-y-auto rounded-lg border">
                    {students.data.students.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          className="w-full px-3 py-2 text-left text-sm hover:bg-muted"
                          onClick={() => setStudent(s)}
                        >
                          {s.name} <span className="text-muted-foreground">{s.studentNo}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">No active student matches.</p>
                )
              ) : null}
            </>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sale-item">Item</Label>
          <Select items={itemChoices} value={contentId} onValueChange={(v) => setContentId(v ?? "")} disabled={saving}>
            <SelectTrigger id="sale-item" className="w-full">
              <SelectValue placeholder="Choose an item" />
            </SelectTrigger>
            <SelectContent>
              {itemChoices.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {options.items.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Nothing is on sale. Publish a paid item in the Content Library first.
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sale-branch">Branch</Label>
          <Select items={branchChoices} value={branch} onValueChange={(v) => setBranchId(v ?? "")} disabled={saving || !item}>
            <SelectTrigger id="sale-branch" className="w-full">
              <SelectValue placeholder="Choose a branch" />
            </SelectTrigger>
            <SelectContent>
              {branchChoices.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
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
        <Button type="submit" disabled={!ready || saving}>
          {saving ? "Creating…" : "Create purchase"}
        </Button>
      </DialogFooter>
    </form>
  )
}
