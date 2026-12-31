"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Textarea } from "@workspace/ui/components/textarea"

import { LoadState } from "@/components/billing/billing-screen"
import { LecturerPage } from "@/components/school/portal-page"
import { Empty, selectClass } from "@/components/school/shared"
import { api, ApiError } from "@/lib/api-client"
import { instantText } from "@/lib/billing"
import { instantInZone } from "@/lib/teaching-exams"
import { useLoad } from "@/lib/use-load"

const said = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.")

type Shown = { id: string; title: string; body: string; publishedAt: string; expiresAt: string | null; courses: string[] }
type Posted = Shown & { over: boolean }
type View = { timeZone: string; courses: { id: string; name: string; branchName: string }[]; posted: Posted[]; received: Shown[] }

export function LecturerNotices() {
  return (
    <LecturerPage title="Notices" description="Notices for you, and the ones you post to your classes.">
      <Notices />
    </LecturerPage>
  )
}

function Notices() {
  const { data, error, reload } = useLoad<View>("/lecturer/teaching/notices")
  const [seen, setSeen] = useState<View>()
  if (data && data !== seen) setSeen(data)
  const view = data ?? seen
  // The notice being changed, or "new".
  const [editing, setEditing] = useState<Posted | "new" | null>(null)
  if (!view) return <LoadState error={error} onRetry={reload} />

  return (
    <div className="flex flex-col gap-6">
      {data === undefined && error ? <LoadState error={error} onRetry={reload} /> : null}
      <section aria-labelledby="yours" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="yours" className="text-lg font-semibold">
            Yours
          </h2>
          <Button onClick={() => setEditing("new")}>New notice</Button>
        </div>
        {view.posted.length === 0 ? <Empty text="You have not posted a notice." /> : null}
        <ul className="flex flex-col gap-3">
          {view.posted.map((n) => (
            <Notice key={n.id} notice={n} timeZone={view.timeZone}>
              {n.over ? <Badge variant="secondary">No longer shown</Badge> : null}
              <Mine notice={n} onEdit={() => setEditing(n)} onRemoved={reload} />
            </Notice>
          ))}
        </ul>
      </section>
      <section aria-labelledby="for-you" className="flex flex-col gap-3">
        <h2 id="for-you" className="text-lg font-semibold">
          For you
        </h2>
        {view.received.length === 0 ? <Empty text="There are no notices for you right now." /> : null}
        <ul className="flex flex-col gap-3">
          {view.received.map((n) => (
            <Notice key={n.id} notice={n} timeZone={view.timeZone} />
          ))}
        </ul>
      </section>
      {editing ? (
        <Editor
          view={view}
          had={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            reload()
          }}
        />
      ) : null}
    </div>
  )
}

function Notice({ notice, timeZone, children }: { notice: Shown; timeZone: string; children?: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-1 rounded-lg border p-4" aria-label={notice.title}>
      <h3 className="font-medium break-words">{notice.title}</h3>
      <p className="text-xs text-muted-foreground">
        {[instantText(notice.publishedAt, timeZone), notice.courses.join(", "), notice.expiresAt ? `Until ${instantText(notice.expiresAt, timeZone)}` : null].filter(Boolean).join(" · ")}
      </p>
      <p className="text-sm break-words whitespace-pre-line">{notice.body}</p>
      {children ? <div className="mt-1 flex flex-wrap items-center gap-2">{children}</div> : null}
    </li>
  )
}

function Mine({ notice, onEdit, onRemoved }: { notice: Posted; onEdit: () => void; onRemoved: () => void }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      await api(`/lecturer/teaching/notices/${notice.id}`, { method: "DELETE" })
    } catch (e) {
      setError(said(e))
    } finally {
      setBusy(false)
      setAsking(false)
      onRemoved()
    }
  }

  if (asking)
    return (
      <>
        <span className="text-sm">Remove this notice?</span>
        <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove()}>
          Yes, remove it
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(false)}>
          No
        </Button>
      </>
    )
  return (
    <>
      <Button size="sm" variant="outline" aria-label={`Edit ${notice.title}`} onClick={onEdit}>
        Edit
      </Button>
      <Button size="sm" variant="outline" aria-label={`Remove ${notice.title}`} onClick={() => setAsking(true)}>
        Remove
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  )
}

function Editor({ view, had, onClose, onSaved }: { view: View; had?: Posted; onClose: () => void; onSaved: () => void }) {
  const [courseId, setCourseId] = useState(view.courses[0]?.id ?? "")
  const [title, setTitle] = useState(had?.title ?? "")
  const [body, setBody] = useState(had?.body ?? "")
  const [until, setUntil] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function save(e: FormEvent) {
    e.preventDefault()
    // Shown to the end of the last day, by the organization's clock.
    const expiresAt = until ? instantInZone(`${until}T23:59`, view.timeZone) : null
    const found = !had && !courseId ? "No courses are assigned to you yet." : !title.trim() ? "Enter a title." : !body.trim() ? "Enter the notice." : until && !expiresAt ? "Enter a real date." : null
    setProblem(found)
    if (found) return
    setSaving(true)
    try {
      await api(had ? `/lecturer/teaching/notices/${had.id}` : "/lecturer/teaching/notices", {
        method: had ? "PATCH" : "POST",
        body: had ? { title: title.trim(), body: body.trim() } : { courseId, title: title.trim(), body: body.trim(), ...(expiresAt ? { expiresAt } : {}) },
      })
      onSaved()
    } catch (err) {
      setProblem(said(err))
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (!next && !saving ? onClose() : undefined)}>
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{had ? "Edit notice" : "New notice"}</DialogTitle>
          <DialogDescription>The students of the course and their parents see it.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} noValidate className="flex flex-col gap-4">
          {had ? null : (
            <div className="flex flex-col gap-1">
              <Label htmlFor="notice-course">Course</Label>
              <select id="notice-course" className={selectClass} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                {view.courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.branchName}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <Label htmlFor="notice-title">Title</Label>
            <Input id="notice-title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="notice-body">Notice</Label>
            <Textarea id="notice-body" maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          {had ? null : (
            <div className="flex flex-col gap-1">
              <Label htmlFor="notice-until">Show until (optional)</Label>
              <Input id="notice-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
            </div>
          )}
          {problem ? (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : had ? "Save" : "Post"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
