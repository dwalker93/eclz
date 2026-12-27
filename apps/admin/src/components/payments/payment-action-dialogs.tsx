"use client"

import { useEffect, useRef, useState } from "react"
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
import { Textarea } from "@workspace/ui/components/textarea"
import {
  BadgeCheckIcon,
  BanIcon,
  BanknoteIcon,
  SearchIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import {
  Field,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { OrganizationDayGate } from "@/components/organization/organization-day-gate"
import {
  REASON_MAX,
  REFERENCE_MAX,
  allocationCheck,
  buildCashBody,
  cashDoneMessage,
  receiptInForce,
  cashOperation,
  cashSignature,
  leavesCashUnresolved,
  resumeCash,
  draftFromSplit,
  fromCents,
  isFinalRefusal,
  toCents,
  validateCash,
  validateReason,
} from "@/hooks/payments/payment-form"
import type { AllocationCheck, CashDraft, CashOperation, UnresolvedCash } from "@/hooks/payments/payment-form"
import type { CashPaymentInput } from "@/hooks/payments/types"
import { formatMoney, itemText } from "@/hooks/payments/payment-view"
import type {
  OpenInvoice,
  OpenItem,
  PaymentRow,
} from "@/hooks/payments/types"
import {
  useRecordCash,
  useRejectPayment,
  useVerifyPayment,
  useVoidPayment,
} from "@/hooks/payments/use-payment-mutations"
import {
  useCashOpenItems,
  useCashStudents,
  usePaymentDetail,
  usePaymentOpenItems,
} from "@/hooks/payments/use-payments"
import { useDaySubmitBlocked } from "@/hooks/organization/use-organization-day"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate } from "@/lib/students-data"

const errorText = (e: unknown, fallback: string) =>
  e instanceof ApiError ? e.message : fallback

/** A value that follows `value` after it has stayed still for `ms`: a box typed into does not ask the server on every key. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms)
    return () => window.clearTimeout(t)
  }, [value, ms])
  return settled
}

/**
 * The allocator: every open item of the student, grouped by invoice and ordered by due date, with a box for how much of the payment goes to it. The
 * lines must add up to the payment exactly (E4); the total below says what is left. The server checks them again when the form is sent.
 */
function AllocationEditor({
  idPrefix,
  invoices,
  items,
  draft,
  check,
  paymentAmount,
  disabled,
  onChange,
}: {
  idPrefix: string
  invoices: OpenInvoice[]
  items: OpenItem[]
  draft: Record<string, string>
  check: AllocationCheck
  paymentAmount: string
  disabled: boolean
  onChange: (itemId: string, value: string) => void
}) {
  const ordered = [...invoices].sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id)
  )
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 rounded-lg border p-3">
        {ordered.map((invoice) => (
          <div key={invoice.id} className="flex flex-col gap-2">
            <p className="text-xs font-medium text-muted-foreground">
              Invoice due {formatDisplayDate(invoice.dueDate)}
            </p>
            {items
              .filter((i) => i.invoiceId === invoice.id)
              .map((item) => {
                const id = `${idPrefix}-${item.itemId}`
                const error = check.rowErrors[item.itemId]
                return (
                  <div
                    key={item.itemId}
                    className="grid grid-cols-[1fr_9rem] items-start gap-3"
                  >
                    <div className="flex flex-col">
                      <label htmlFor={id} className="text-sm">
                        {itemText(item)}
                      </label>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        Owes {formatMoney(item.outstanding)}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Input
                        id={id}
                        inputMode="decimal"
                        value={draft[item.itemId] ?? ""}
                        onChange={(e) => onChange(item.itemId, e.target.value)}
                        disabled={disabled}
                        placeholder="0.00"
                        className="text-right tabular-nums"
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `${id}-error` : undefined}
                      />
                      {error ? (
                        <p
                          id={`${id}-error`}
                          role="alert"
                          className="text-xs text-destructive"
                        >
                          {error}
                        </p>
                      ) : null}
                    </div>
                  </div>
                )
              })}
          </div>
        ))}
      </div>
      <div
        role="status"
        aria-live="polite"
        className={
          check.canSubmit
            ? "flex items-center justify-between gap-3 rounded-lg border border-emerald-600/20 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400"
            : "flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm"
        }
      >
        <span className="tabular-nums">
          Allocated {formatMoney(fromCents(check.allocatedCents))} of{" "}
          {formatMoney(paymentAmount)}
        </span>
        <span className="text-xs tabular-nums">
          {check.canSubmit
            ? "Fully allocated"
            : check.remainingCents > 0
              ? `${formatMoney(fromCents(check.remainingCents))} left`
              : check.remainingCents < 0
                ? `${formatMoney(fromCents(-check.remainingCents))} over`
                : ""}
        </span>
      </div>
    </div>
  )
}

/** `receiptPaymentId` is set when the action left a receipt in force, so it can be printed straight away. */
type DoneHandler = (message: string, receiptPaymentId?: string) => void

/** Verify: allocate the payment to what the student owes, issue the receipt. Starts from the split the server would make. */
export function VerifyPaymentDialog({
  payment,
  open,
  onOpenChange,
  onDone,
}: {
  payment: PaymentRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: DoneHandler
}) {
  // The mutation belongs to the dialog, not to the form: once the verify is committed the open items are read again, and the payment is no longer
  // pending, which replaces the form with a refusal. The form's own callbacks would then never run; the dialog's still do, so the receipt is always shown
  // and the lock always released.
  const verify = useVerifyPayment()
  const saving = verify.isPending
  return (
    <Dialog
      open={open && payment !== null}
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
            <BadgeCheckIcon className="size-4" aria-hidden="true" />
            Verify payment
          </DialogTitle>
          <DialogDescription>
            {payment
              ? `${payment.studentName} · ${payment.studentNo} · ${formatMoney(payment.amount)}`
              : ""}
          </DialogDescription>
        </DialogHeader>
        {open && payment ? (
          <VerifyBody
            key={payment.id}
            payment={payment}
            verify={verify}
            onCancel={() => onOpenChange(false)}
            onDone={(message, paymentId) => {
              onOpenChange(false)
              onDone(message, paymentId)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

type VerifyMutation = ReturnType<typeof useVerifyPayment>

function VerifyBody({
  payment,
  verify,
  onCancel,
  onDone,
}: {
  payment: PaymentRow
  verify: VerifyMutation
  onCancel: () => void
  onDone: DoneHandler
}) {
  const query = usePaymentOpenItems(payment.id)
  if (query.isError) {
    return (
      <div className="flex flex-col gap-4">
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 text-sm text-destructive"
        >
          <span>
            {errorText(query.error, "Could not load what this payment can be allocated to.")}
          </span>
          {/* A refusal about the payment itself (someone else acted first) will not change by asking again; a lost connection or a server error may. */}
          {query.error instanceof ApiError && isFinalRefusal(query.error.status) ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Close
          </Button>
        </DialogFooter>
      </div>
    )
  }
  if (!query.data) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading what the student owes…
      </p>
    )
  }
  return (
    <VerifyForm
      payment={payment}
      data={query.data}
      verify={verify}
      onCancel={onCancel}
      onDone={onDone}
    />
  )
}

function VerifyForm({
  payment,
  data,
  verify,
  onCancel,
  onDone,
}: {
  payment: PaymentRow
  data: { invoices: OpenInvoice[]; items: OpenItem[]; defaultSplit: Parameters<typeof draftFromSplit>[1] }
  verify: VerifyMutation
  onCancel: () => void
  onDone: DoneHandler
}) {
  const [draft, setDraft] = useState(() =>
    draftFromSplit(data.items, data.defaultSplit)
  )
  const [serverError, setServerError] = useState<string | null>(null)
  const check = allocationCheck({
    paymentAmount: payment.amount,
    items: data.items,
    draft,
  })
  const saving = verify.isPending
  const nothingOpen = data.items.length === 0

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving || !check.canSubmit) return
    setServerError(null)
    verify.mutate(
      { id: payment.id, allocations: check.lines },
      {
        onSuccess: (result) =>
          onDone(`Payment verified. Receipt ${result.receiptNo} issued.`, payment.id),
        onError: (e) =>
          setServerError(errorText(e, "Could not verify the payment.")),
      }
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {nothingOpen ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-amber-600/20 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400"
        >
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            This student owes nothing open in {payment.branchName}, so there is
            nothing to allocate this payment to. Reject it, or issue the
            invoice first and verify it afterwards.
          </span>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Split the payment across what the student owes. It starts from the
            oldest due date first; change the amounts if the slip says
            otherwise. A payment is allocated in full or not at all.
          </p>
          <AllocationEditor
            idPrefix="vp"
            invoices={data.invoices}
            items={data.items}
            draft={draft}
            check={check}
            paymentAmount={payment.amount}
            disabled={saving}
            onChange={(itemId, value) => {
              setDraft((d) => ({ ...d, [itemId]: value }))
              setServerError(null)
            }}
          />
          <div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => setDraft(draftFromSplit(data.items, data.defaultSplit))}
            >
              Reset to the suggested split
            </Button>
          </div>
        </>
      )}
      {!nothingOpen && check.error && !check.canSubmit ? (
        <p className="text-sm text-muted-foreground">{check.error}</p>
      ) : null}
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || nothingOpen || !check.canSubmit}>
          <BadgeCheckIcon data-icon="inline-start" />
          {saving ? "Verifying…" : "Verify and issue receipt"}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Reject (a pending payment) or void (a verified one): both need a reason, which the audit log keeps. Void says what it reverses. */
export function ReasonDialog({
  kind,
  payment,
  open,
  onOpenChange,
  onDone,
}: {
  kind: "reject" | "void"
  payment: PaymentRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: DoneHandler
}) {
  const [saving, setSaving] = useState(false)
  const isVoid = kind === "void"
  return (
    <Dialog
      open={open && payment !== null}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isVoid ? (
              <BanIcon className="size-4" aria-hidden="true" />
            ) : (
              <XIcon className="size-4" aria-hidden="true" />
            )}
            {isVoid ? "Void payment" : "Reject payment"}
          </DialogTitle>
          <DialogDescription>
            {payment
              ? `${payment.studentName} · ${payment.studentNo} · ${formatMoney(payment.amount)}`
              : ""}
          </DialogDescription>
        </DialogHeader>
        {open && payment ? (
          <ReasonForm
            key={`${kind}-${payment.id}`}
            kind={kind}
            payment={payment}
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

function ReasonForm({
  kind,
  payment,
  onSaving,
  onCancel,
  onDone,
}: {
  kind: "reject" | "void"
  payment: PaymentRow
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onDone: DoneHandler
}) {
  const isVoid = kind === "void"
  const reject = useRejectPayment()
  const voidPayment = useVoidPayment()
  const detail = usePaymentDetail(isVoid ? payment.id : null)
  const [reason, setReason] = useState("")
  const [reasonError, setReasonError] = useState<string | undefined>()
  const [serverError, setServerError] = useState<string | null>(null)
  const saving = reject.isPending || voidPayment.isPending
  // A void says what it reverses, so it is not offered until that has been read (a failed re-read after a good one does not count). A rejection reverses nothing.
  const previewReady = !isVoid || (detail.data !== undefined && !detail.isError)

  const active = detail.data?.allocations.filter((a) => a.reversedAt === null) ?? []
  const activeTotal = active.reduce((s, a) => s + (toCents(a.amount) ?? 0), 0)
  const receipt = detail.data?.receipts.find((r) => r.status === "issued")

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving || !previewReady) return
    const checked = validateReason(reason)
    if (checked.error !== null) {
      setReasonError(checked.error)
      return
    }
    setReasonError(undefined)
    setServerError(null)
    onSaving(true)
    const handlers = {
      onError: (e: unknown) =>
        setServerError(
          errorText(e, isVoid ? "Could not void the payment." : "Could not reject the payment.")
        ),
      onSettled: () => onSaving(false),
    }
    if (isVoid)
      voidPayment.mutate(
        { id: payment.id, reason: checked.value },
        { ...handlers, onSuccess: () => onDone("Payment voided. Its allocations and receipt are reversed.") }
      )
    else
      reject.mutate(
        { id: payment.id, reason: checked.value },
        { ...handlers, onSuccess: () => onDone("Payment rejected.") }
      )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {isVoid ? (
        detail.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
            <span>Could not load what this will reverse. {errorText(detail.error, "")}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void detail.refetch()}>
              Try again
            </Button>
          </div>
        ) : !detail.data ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading what this will reverse…
          </p>
        ) : (
          <div className="flex flex-col gap-1 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
            <span className="font-medium">Voiding reverses</span>
            <span className="text-muted-foreground">
              {active.length} {active.length === 1 ? "allocation" : "allocations"}{" "}
              totalling {formatMoney(fromCents(activeTotal))}
              {receipt ? ` and receipt ${receipt.receiptNo}` : ""}. The
              invoices go back to owing that amount, and any commission that
              was accrued from them is reversed. The record stays.
            </span>
          </div>
        )
      ) : (
        <p className="text-sm text-muted-foreground">
          The payment is closed without touching any invoice. The reason is kept
          in the audit log.
        </p>
      )}
      <Field
        id={`${kind}-reason`}
        label="Reason"
        required
        error={reasonError}
        hint={`${reason.trim().length}/${REASON_MAX}`}
      >
        <Textarea
          id={`${kind}-reason`}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value)
            setReasonError(undefined)
            setServerError(null)
          }}
          disabled={saving}
          maxLength={REASON_MAX + 100}
          rows={3}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? `${kind}-reason-error` : undefined}
          placeholder={isVoid ? "Why is this payment being voided?" : "Why is this payment being rejected?"}
        />
      </Field>
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={saving || !previewReady}>
          {saving ? (isVoid ? "Voiding…" : "Rejecting…") : isVoid ? "Void payment" : "Reject payment"}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Cash received at the counter: recorded and verified in one step, allocated to what the student owes in one branch. */
export function CashPaymentDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: DoneHandler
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
            <BanknoteIcon className="size-4" aria-hidden="true" />
            Record cash payment
          </DialogTitle>
          <DialogDescription>
            Cash is verified as it is recorded and a receipt is issued. It can
            only be allocated to what the student owes in that branch.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <OrganizationDayGate>
            {(today) => (
              <CashForm
                today={today}
                onSaving={setSaving}
                onCancel={() => onOpenChange(false)}
                onDone={(message, paymentId) => {
                  onOpenChange(false)
                  onDone(message, paymentId)
                }}
              />
            )}
          </OrganizationDayGate>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function CashForm({
  today,
  onSaving,
  onCancel,
  onDone,
}: {
  today: string
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onDone: DoneHandler
}) {
  const record = useRecordCash()
  const dayBlocked = useDaySubmitBlocked()
  // One id for one collection: pressing again after a lost answer sends the same id, so the server answers with the first receipt instead of recording twice.
  const operation = useRef<CashOperation | null>(null)
  // The request whose answer never came, kept exactly as sent: the refresh after a failure can change the default split, which must not change the entry.
  const unresolved = useRef<UnresolvedCash | null>(null)
  const [form, setForm] = useState<CashDraft>({
    studentId: "",
    branchId: "",
    amount: "",
    paidOn: "",
    referenceNo: "",
  })
  const [chosen, setChosen] = useState<string | null>(null)
  const [input, setInput] = useState("")
  const term = useDebounced(input.trim(), 300)
  const [manual, setManual] = useState<Record<string, string> | null>(null)
  const [errors, setErrors] = useState<ReturnType<typeof validateCash>>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const saving = record.isPending

  const students = useCashStudents(term)
  const resultsCurrent = term === input.trim()
  const searching = !chosen && input.trim().length >= 2

  // The default split follows the amount once it has stopped changing; typing in a box takes over until "Fill oldest first".
  const cents = toCents(form.amount)
  const amountText = cents !== null && cents > 0 ? fromCents(cents) : ""
  const askedAmount = useDebounced(amountText, 300)
  const open = useCashOpenItems(form.studentId, form.branchId, askedAmount)
  const loaded = open.data && !open.isPlaceholderData && !open.isError ? open.data : null
  const draft = loaded
    ? (manual ?? draftFromSplit(loaded.items, loaded.defaultSplit))
    : {}
  const settled = askedAmount === amountText
  const check = allocationCheck({
    paymentAmount: amountText || "0",
    items: loaded?.items ?? [],
    draft,
  })

  function set<K extends keyof CashDraft>(key: K, value: CashDraft[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key === "studentId" ? "student" : key]: undefined }))
    setServerError(null)
  }

  function choose(s: { studentId: string; branchId: string; fullName: string; studentNo: string; branchName: string }) {
    setForm((f) => ({ ...f, studentId: s.studentId, branchId: s.branchId }))
    setChosen(`${s.fullName} · ${s.studentNo} · ${s.branchName}`)
    setManual(null)
    setErrors((e) => ({ ...e, student: undefined }))
  }

  function clearStudent() {
    setForm((f) => ({ ...f, studentId: "", branchId: "" }))
    setChosen(null)
    setInput("")
    setManual(null)
  }

  const signature = cashSignature(form, manual)
  // Whether the next press sends the earlier request again (the answer to it never came), whatever the open invoices say now.
  const retrying = resumeCash(unresolved.current, signature) !== null
  // An edit makes it a new entry.
  useEffect(() => {
    if (unresolved.current && unresolved.current.signature !== signature) unresolved.current = null
  }, [signature])

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const again = resumeCash(unresolved.current, signature)
    let body: CashPaymentInput
    let id: string
    if (again) {
      // The same request as before, whatever the open invoices say now.
      body = again.body
      id = again.id
    } else {
      if (dayBlocked) return
      const found = validateCash(form, today)
      setErrors(found)
      if (Object.keys(found).length > 0) return
      if (!loaded || !settled || !check.canSubmit) return
      body = buildCashBody(form, check.lines)
      operation.current = cashOperation(operation.current, body, () => crypto.randomUUID())
      id = operation.current.id
    }
    setServerError(null)
    onSaving(true)
    unresolved.current = { signature, id, body }
    record.mutate({ ...body, operationId: id }, {
      onSuccess: (r) => {
        unresolved.current = null
        onDone(cashDoneMessage(r), receiptInForce(r))
      },
      onError: (e) => {
        if (!leavesCashUnresolved(e instanceof ApiError ? e.status : null)) unresolved.current = null
        setServerError(errorText(e, "Could not record the cash payment."))
      },
      onSettled: () => onSaving(false),
    })
  }

  const nothingOpen = loaded !== null && loaded.items.length === 0

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Field id="cash-student" label="Student" required error={errors.student} hint="Only students with an open invoice in a branch you can record cash for.">
        {chosen ? (
          <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
            <span className="truncate">{chosen}</span>
            <Button type="button" variant="ghost" size="icon-xs" onClick={clearStudent} disabled={saving} aria-label="Choose a different student">
              <XIcon />
            </Button>
          </div>
        ) : (
          <>
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="cash-student"
                type="search"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Type at least two letters"
                disabled={saving}
                className="pl-8"
                maxLength={100}
                aria-invalid={errors.student ? true : undefined}
              />
            </div>
            {searching ? (
              !resultsCurrent || students.isPending ? (
                <p role="status" className="text-xs text-muted-foreground">Searching…</p>
              ) : students.isError ? (
                <p role="alert" className="text-xs text-destructive">Could not search students. {errorText(students.error, "")}</p>
              ) : students.data.students.length === 0 ? (
                <p className="text-xs text-muted-foreground">No student with an open invoice matches &ldquo;{term}&rdquo;.</p>
              ) : (
                <ul aria-label="Matching students" className="flex max-h-44 flex-col overflow-y-auto rounded-md border">
                  {students.data.students.map((s) => (
                    <li key={`${s.studentId}-${s.branchId}`}>
                      <button
                        type="button"
                        onClick={() => choose(s)}
                        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                      >
                        <span className="truncate font-medium">{s.fullName}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {s.studentNo} · {s.branchName} · {s.openInvoices} open
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : null}
          </>
        )}
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field id="cash-amount" label="Amount (LKR)" required error={errors.amount}>
          <Input
            id="cash-amount"
            inputMode="decimal"
            value={form.amount}
            onChange={(e) => {
              set("amount", e.target.value)
              setManual(null)
            }}
            disabled={saving}
            placeholder="0.00"
            className="tabular-nums"
            aria-invalid={errors.amount ? true : undefined}
            aria-describedby={errors.amount ? "cash-amount-error" : undefined}
          />
        </Field>
        <Field id="cash-paid-on" label="Received on" optional error={errors.paidOn} hint="Defaults to today.">
          <Input
            id="cash-paid-on"
            type="date"
            value={form.paidOn}
            max={today}
            onChange={(e) => set("paidOn", e.target.value)}
            disabled={saving}
            aria-invalid={errors.paidOn ? true : undefined}
            aria-describedby={errors.paidOn ? "cash-paid-on-error" : undefined}
          />
        </Field>
        <Field id="cash-reference" label="Reference" optional error={errors.referenceNo}>
          <Input
            id="cash-reference"
            value={form.referenceNo}
            onChange={(e) => set("referenceNo", e.target.value)}
            disabled={saving}
            maxLength={REFERENCE_MAX + 20}
            aria-invalid={errors.referenceNo ? true : undefined}
            aria-describedby={errors.referenceNo ? "cash-reference-error" : undefined}
          />
        </Field>
      </div>

      {form.studentId ? (
        open.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
            <span>Could not load what the student owes. {errorText(open.error, "")}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void open.refetch()}>
              Try again
            </Button>
          </div>
        ) : !loaded ? (
          <p role="status" className="text-sm text-muted-foreground">Loading what the student owes…</p>
        ) : nothingOpen ? (
          <p role="alert" className="text-sm text-destructive">
            This student owes nothing open in this branch, so there is nothing to allocate cash to.
          </p>
        ) : amountText === "" ? (
          <p className="text-sm text-muted-foreground">Enter the amount to see how it is allocated.</p>
        ) : (
          <>
            <AllocationEditor
              idPrefix="cp"
              invoices={loaded.invoices}
              items={loaded.items}
              draft={draft}
              check={check}
              paymentAmount={amountText}
              disabled={saving}
              onChange={(itemId, value) => {
                setManual({ ...draft, [itemId]: value })
                setServerError(null)
              }}
            />
            <div>
              <Button type="button" variant="ghost" size="sm" disabled={saving || manual === null} onClick={() => setManual(null)}>
                Fill the oldest first
              </Button>
            </div>
            {!check.canSubmit && check.error ? (
              <p className="text-sm text-muted-foreground">{check.error}</p>
            ) : null}
          </>
        )
      ) : null}

      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || (!retrying && (dayBlocked || !loaded || !settled || nothingOpen || !check.canSubmit))}>
          <BanknoteIcon data-icon="inline-start" />
          {saving ? "Recording…" : "Record and verify"}
        </Button>
      </DialogFooter>
    </form>
  )
}
