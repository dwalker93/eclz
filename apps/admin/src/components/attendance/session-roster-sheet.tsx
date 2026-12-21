"use client"

import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import {
  BanIcon,
  QrCodeIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
  UsersIcon,
} from "lucide-react"

import { AttendanceStatusBadge } from "@/components/attendance/attendance-status-badge"
import {
  NOTE_MAX,
  attended,
  changedEntries,
  draftProblem,
  draftsFromRoster,
  isDirty,
  mergeDrafts,
  restAbsentBlock,
  submittedDrafts,
  tallyText,
  unmarkedCount,
} from "@/hooks/attendance/attendance-form"
import { PartialSaveError } from "@/hooks/attendance/mark-batches"
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_STATUS_LABELS,
  dayText,
  deliveryLabels,
  phaseReason,
  sessionPhase,
  timeRange,
} from "@/hooks/attendance/attendance-view"
import type {
  AttendanceStatus,
  AttendedVia,
  DraftMark,
  Roster,
  SessionRow,
} from "@/hooks/attendance/types"
import { useSessionRoster } from "@/hooks/attendance/use-attendance"
import {
  useCancelSession,
  useMarkAttendance,
  useMarkRemainingAbsent,
  useScanQr,
} from "@/hooks/attendance/use-attendance-mutations"
import { useOrganizationDay } from "@/hooks/organization/use-organization-day"
import { ApiError } from "@/lib/api-client"

type Notice = (message: string) => void

function errorText(e: unknown, fallback: string): string {
  if (e instanceof PartialSaveError) {
    return `Saved ${e.saved} of ${e.total} marks before it stopped: ${errorText(e.failure, fallback)} The rest are still here. Save again to send them.`
  }
  if (!(e instanceof ApiError)) return fallback
  // A student who left the roster since it was read: the screen's copy is out of date.
  return e.code === "student_not_enrolled" ? `${e.message} Reload the roster and try again.` : e.message
}

/**
 * One session's register: who is on it and what is marked, with the marking controls when the caller may mark and the session is open. The roster is
 * read when the sheet opens and held as its own copy, so the organization's day turning over does not close it or reset what has been picked.
 */
export function SessionRosterSheet({
  session,
  open,
  onOpenChange,
  qrEnabled,
  onNotice,
}: {
  session: SessionRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  qrEnabled: boolean
  onNotice: Notice
}) {
  const [busy, setBusy] = useState(false)
  return (
    <Sheet
      open={open && session !== null}
      onOpenChange={(next) => {
        if (!next && busy) return
        onOpenChange(next)
      }}
    >
      <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-2xl">
        {session ? (
          <SessionBody
            key={session.id}
            session={session}
            qrEnabled={qrEnabled}
            onBusy={setBusy}
            onClose={() => onOpenChange(false)}
            onNotice={onNotice}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function SessionBody({
  session,
  qrEnabled,
  onBusy,
  onClose,
  onNotice,
}: {
  session: SessionRow
  qrEnabled: boolean
  onBusy: (busy: boolean) => void
  onClose: () => void
  onNotice: Notice
}) {
  const query = useSessionRoster(session.id)
  const today = useOrganizationDay().today
  // The roster read carries the session's own standing: a cancellation made elsewhere shows after a reload, in the banner, the controls and the phase,
  // while the row the sheet was opened from keeps naming the session (so its drafts and its place are not lost).
  const liveStatus = query.data?.session.status ?? session.status
  const current: SessionRow = liveStatus === session.status ? session : { ...session, status: liveStatus }
  const phase = sessionPhase(current, today)
  const reason = phaseReason(phase, session.sessionDate)
  const canEdit = session.canMark && phase === "open"

  return (
    <>
      <SheetHeader className="gap-1 border-b px-6 py-5">
        <SheetTitle className="flex flex-wrap items-center gap-2">
          {session.courseName}
          <Badge variant="outline" className="rounded-full">
            {deliveryLabels[session.deliveryMode]}
          </Badge>
          {current.status === "cancelled" ? (
            <Badge variant="outline" className="rounded-full border-destructive/30 text-destructive">
              Cancelled
            </Badge>
          ) : null}
        </SheetTitle>
        <SheetDescription>
          {dayText(session.sessionDate)} · {timeRange(session)} · {session.branchName}
          {session.topic ? ` · ${session.topic}` : ""}
        </SheetDescription>
      </SheetHeader>

      <div className="flex flex-1 flex-col gap-4 px-6 py-5">
        {reason ? (
          <div role="status" className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{reason}</span>
          </div>
        ) : !session.canMark ? (
          <div role="status" className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>You can read this register but not mark it in this branch.</span>
          </div>
        ) : null}

        {query.isError && !query.data ? (
          <div role="alert" className="flex flex-col items-start gap-2 text-sm text-destructive">
            <p>{query.error instanceof ApiError ? query.error.message : "Could not load the roster."}</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </div>
        ) : !query.data ? (
          <div className="flex flex-col gap-2" role="status" aria-label="Loading the roster">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : (
          <>
            {/* A failed re-read leaves the roster and the drafts where they are; the error sits above them with its own retry. */}
            {query.isError ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive">
                <p>{query.error instanceof ApiError ? query.error.message : "Could not reload the roster."} What is shown may be out of date.</p>
                <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
                  Try again
                </Button>
              </div>
            ) : null}
            <RosterForm
            session={current}
            data={query.data}
            canEdit={canEdit}
            canCancel={session.canMark && phase !== "cancelled"}
            qrEnabled={qrEnabled && canEdit}
            fetching={query.isFetching}
            onReload={() => void query.refetch()}
            onBusy={onBusy}
            onClose={onClose}
            onNotice={onNotice}
            />
          </>
        )}
      </div>
    </>
  )
}

function RosterForm({
  session,
  data,
  canEdit,
  canCancel,
  qrEnabled,
  fetching,
  onReload,
  onBusy,
  onClose,
  onNotice,
}: {
  session: SessionRow
  data: Roster
  canEdit: boolean
  canCancel: boolean
  qrEnabled: boolean
  fetching: boolean
  onReload: () => void
  onBusy: (busy: boolean) => void
  onClose: () => void
  onNotice: Notice
}) {
  const mark = useMarkAttendance()
  const rest = useMarkRemainingAbsent()
  const cancel = useCancelSession()
  const scan = useScanQr()
  const students = data.students
  const mode = session.deliveryMode
  const [drafts, setDrafts] = useState<Record<string, DraftMark>>(() => draftsFromRoster(students))
  const baseline = useRef(students)
  const [confirm, setConfirm] = useState<"rest" | "cancel" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pending = mark.isPending || rest.isPending || cancel.isPending || scan.isPending
  // What the last accepted save sent, until the roster read after it has been merged in.
  const sent = useRef<Record<string, DraftMark> | null>(null)

  // After a save, a scan or a reload the saved values change: rows the person has not touched, or has not touched since they were saved, follow them;
  // rows edited since keep their draft. The old roster and the sent rows are taken here, not inside the updater, which React may run later.
  useEffect(() => {
    const previous = baseline.current
    if (previous === students) return
    baseline.current = students
    const submitted = sent.current ?? undefined
    sent.current = null
    setDrafts((d) => mergeDrafts(previous, students, d, submitted))
  }, [students])

  useEffect(() => onBusy(pending), [pending, onBusy])

  const entries = changedEntries(students, drafts, mode)
  const problem = draftProblem(students, drafts)
  const dirty = isDirty(students, drafts)
  const unmarked = unmarkedCount(students)
  const restBlock = restAbsentBlock({ unsaved: entries.length, unmarked, busy: pending || fetching })

  function setDraft(studentId: string, patch: Partial<DraftMark>) {
    setDrafts((d) => ({ ...d, [studentId]: { ...(d[studentId] ?? { status: null, attendedVia: "", note: "" }), ...patch } }))
    setError(null)
  }

  function save(event?: FormEvent) {
    event?.preventDefault()
    if (pending || entries.length === 0 || problem) return
    setError(null)
    const atSave = drafts
    mark.mutate(
      {
        id: session.id,
        entries,
        // Before the roster is read again: the rows the server took (all, or those before a part-way stop) are what the merge treats as saved.
        onAccepted: (accepted) => {
          sent.current = submittedDrafts(accepted, atSave)
        },
      },
      {
        onSuccess: (r) => {
          onNotice(
            `Saved ${r.marked} ${r.marked === 1 ? "mark" : "marks"}.${r.notifications > 0 ? ` ${r.notifications} guardian ${r.notifications === 1 ? "notice" : "notices"} sent.` : ""}`
          )
        },
        onError: (e) => setError(errorText(e, "Could not save the attendance.")),
      }
    )
  }

  function markRest() {
    // The count was worked out from saved marks, so nothing unsaved or in flight may sit under it.
    if (restBlock) return
    setError(null)
    rest.mutate(session.id, {
      onSuccess: (r) => {
        setConfirm(null)
        onNotice(r.marked === 0 ? "Everyone was already marked." : `Marked ${r.marked} absent.${r.notifications > 0 ? ` ${r.notifications} guardian notices sent.` : ""}`)
      },
      onError: (e) => {
        setConfirm(null)
        setError(errorText(e, "Could not mark the rest absent."))
      },
    })
  }

  function cancelSession() {
    setError(null)
    cancel.mutate(session.id, {
      onSuccess: () => {
        onNotice("Session cancelled.")
        onClose()
      },
      onError: (e) => {
        setConfirm(null)
        setError(errorText(e, "Could not cancel the session."))
      },
    })
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <UsersIcon className="size-4" aria-hidden="true" />
          {students.length} {students.length === 1 ? "student" : "students"} · {tallyText(students)}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onReload}
          disabled={fetching || pending}
          title={dirty ? "Unsaved changes stay as they are." : undefined}
        >
          <RefreshCwIcon data-icon="inline-start" className={fetching ? "animate-spin" : undefined} />
          Reload roster
        </Button>
      </div>

      {qrEnabled ? <QrScan sessionId={session.id} scan={scan} disabled={pending} onNotice={onNotice} /> : null}

      {students.length === 0 ? (
        <p role="status" className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No student is enrolled for this session on its day.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border" aria-label="Roster">
          {students.map((s) => {
            const d = drafts[s.studentId] ?? { status: s.status, attendedVia: "", note: "" }
            return (
              <li key={s.studentId} className="flex flex-col gap-2 px-3 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">{s.name}</span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      {s.studentNo}
                      {s.restricted ? (
                        <Badge variant="outline" className="rounded-full border-amber-600/30 text-amber-700 dark:text-amber-400">
                          Restricted
                        </Badge>
                      ) : null}
                    </span>
                  </div>
                  {canEdit ? (
                    <div role="group" aria-label={`Status for ${s.name}`} className="inline-flex flex-wrap gap-1">
                      {ATTENDANCE_STATUSES.map((status) => (
                        <StatusButton
                          key={status}
                          status={status}
                          active={d.status === status}
                          onClick={() => setDraft(s.studentId, { status })}
                        />
                      ))}
                    </div>
                  ) : (
                    <AttendanceStatusBadge status={s.status} />
                  )}
                </div>

                {canEdit && mode === "hybrid" && attended(d.status) ? (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    Attended
                    <select
                      aria-label={`How ${s.name} attended`}
                      value={d.attendedVia}
                      onChange={(e) => setDraft(s.studentId, { attendedVia: e.target.value as AttendedVia | "" })}
                      className="h-8 rounded-md border bg-background px-2 text-sm text-foreground"
                    >
                      <option value="">As the student usually does</option>
                      <option value="physical">In person</option>
                      <option value="online">Online</option>
                    </select>
                  </label>
                ) : !canEdit && s.attendedVia && hybridShows(mode) ? (
                  <p className="text-xs text-muted-foreground">Attended {s.attendedVia === "online" ? "online" : "in person"}</p>
                ) : null}

                {canEdit ? (
                  <Input
                    value={d.note}
                    onChange={(e) => setDraft(s.studentId, { note: e.target.value })}
                    placeholder="Note (optional)"
                    aria-label={`Note for ${s.name}`}
                    aria-invalid={d.note.length > NOTE_MAX ? true : undefined}
                    className="h-8 text-sm"
                  />
                ) : s.note ? (
                  <p className="text-xs text-muted-foreground">{s.note}</p>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}

      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {confirm === "rest" && restBlock ? (
        <p role="status" className="text-sm text-muted-foreground">
          {restBlock}
        </p>
      ) : null}

      {confirm === "rest" ? (
        <div role="alertdialog" aria-label="Mark the rest absent" className="flex flex-col gap-2 rounded-lg border border-amber-600/30 bg-amber-500/5 p-3 text-sm">
          <p>
            Mark {unmarked} {unmarked === 1 ? "student" : "students"} absent? Their guardians are notified once. Students already marked are not changed.
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={markRest} disabled={pending || restBlock !== null}>
              {rest.isPending ? "Marking…" : "Mark absent"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setConfirm(null)} disabled={pending}>
              Keep as is
            </Button>
          </div>
        </div>
      ) : null}

      {confirm === "cancel" ? (
        <div role="alertdialog" aria-label="Cancel the session" className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
          <p>Cancel this session? It cannot be cancelled once any attendance is marked, and cancelling cannot be undone.</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="destructive" onClick={cancelSession} disabled={pending}>
              {cancel.isPending ? "Cancelling…" : "Cancel session"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setConfirm(null)} disabled={pending}>
              Keep session
            </Button>
          </div>
        </div>
      ) : null}

      {canEdit || canCancel ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          <div className="flex flex-wrap gap-2">
            {canEdit ? (
              <Button type="button" variant="outline" onClick={() => setConfirm("rest")} disabled={restBlock !== null} title={restBlock ?? undefined}>
                Mark rest absent
              </Button>
            ) : null}
            {canCancel ? (
              <Button type="button" variant="ghost" onClick={() => setConfirm("cancel")} disabled={pending}>
                <BanIcon data-icon="inline-start" />
                Cancel session
              </Button>
            ) : null}
          </div>
          {canEdit ? (
            <Button type="submit" disabled={pending || entries.length === 0 || problem !== null}>
              {mark.isPending ? "Saving…" : entries.length > 0 ? `Save ${entries.length} ${entries.length === 1 ? "change" : "changes"}` : "Save"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </form>
  )
}

const hybridShows = (mode: string) => mode === "hybrid"

function StatusButton({ status, active, onClick }: { status: AttendanceStatus; active: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? "default" : "outline"}
      aria-pressed={active}
      onClick={onClick}
      className="h-8 px-2.5"
    >
      {ATTENDANCE_STATUS_LABELS[status]}
    </Button>
  )
}

/** A card reader that types the token and presses Enter works here; there is no camera. The student's name comes back so the scanner sees who was marked. */
function QrScan({ sessionId, scan, disabled, onNotice }: { sessionId: string; scan: ReturnType<typeof useScanQr>; disabled: boolean; onNotice: Notice }) {
  const [token, setToken] = useState("")
  // After a scan the field is disabled until the answer is in; the wish to be back in it is kept, and acted on once it can take focus again.
  const [refocus, setRefocus] = useState(false)
  const [late, setLate] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const blocked = disabled || scan.isPending

  useEffect(() => {
    if (!refocus || blocked) return
    input.current?.focus()
    setRefocus(false)
  }, [refocus, blocked])

  function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    const t = token.trim()
    if (t.length < 8 || scan.isPending) {
      if (t.length > 0 && t.length < 8) setResult({ ok: false, text: "That card code is too short." })
      return
    }
    scan.mutate(
      { id: sessionId, qrToken: t, late },
      {
        onSuccess: (r) => {
          setResult({
            ok: true,
            text: r.alreadyMarked
              ? `${r.name} (${r.studentNo}) was already marked ${r.status}.`
              : `${r.name} (${r.studentNo}) marked ${r.status}.`,
          })
          if (!r.alreadyMarked) onNotice(`${r.name} marked ${r.status}.`)
        },
        onError: (e) => setResult({ ok: false, text: errorText(e, "Could not read the card.") }),
        onSettled: () => {
          setToken("")
          setRefocus(true)
        },
      }
    )
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3">
      <div className="flex items-center gap-2 text-sm font-medium">
        <QrCodeIcon className="size-4" aria-hidden="true" />
        Scan a card
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={input}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit(e)
          }}
          placeholder="Scan or type the card code, then Enter"
          aria-label="Card code"
          autoComplete="off"
          maxLength={200}
          disabled={blocked}
          className="h-8 min-w-48 flex-1 text-sm"
        />
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={late} onChange={(e) => setLate(e.target.checked)} />
          Mark as late
        </label>
      </div>
      {result ? (
        <p role={result.ok ? "status" : "alert"} className={result.ok ? "text-sm" : "text-sm text-destructive"}>
          {result.text}
        </p>
      ) : null}
    </div>
  )
}
