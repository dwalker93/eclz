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
import { money } from "@/lib/billing"
import {
  accessText,
  isWebLink,
  itemStatusText,
  MATERIAL_ACCEPT,
  MATERIAL_HINT,
  materialProblem,
  uploadMaterial,
  type TeacherItem,
  type TeacherMaterials,
} from "@/lib/teaching-materials"
import { useLoad } from "@/lib/use-load"

const said = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.")

export function LecturerMaterials() {
  return (
    <LecturerPage title="Learning Materials" description="Files and recordings you give to your students.">
      <Materials />
    </LecturerPage>
  )
}

function Materials() {
  const { data, error, reload } = useLoad<TeacherMaterials>("/lecturer/content/items")
  // The page stays up while it is read again after a change.
  const [seen, setSeen] = useState<TeacherMaterials>()
  if (data && data !== seen) setSeen(data)
  const view = data ?? seen
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [courseId, setCourseId] = useState("")
  if (!view) return <LoadState error={error} onRetry={reload} />

  const items = courseId ? view.items.filter((i) => i.courses.some((c) => c.id === courseId)) : view.items
  return (
    <div className="flex flex-col gap-4">
      {data === undefined && error ? <LoadState error={error} onRetry={reload} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm">
          Course
          <select className={selectClass} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">All</option>
            {view.courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <Button
          onClick={() => {
            setNotice(null)
            setAdding(true)
          }}
        >
          Add material
        </Button>
      </div>
      {notice ? (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {notice}
        </p>
      ) : null}
      {items.length === 0 ? <Empty text={courseId ? "Nothing in this course yet." : "You have not added anything yet."} /> : null}
      <ul className="flex flex-col gap-3">
        {items.map((i) => (
          <Item key={i.id} item={i} view={view} onChanged={reload} />
        ))}
      </ul>
      {adding ? (
        <AddDialog
          view={view}
          onClose={() => setAdding(false)}
          onSaved={(message) => {
            setAdding(false)
            setNotice(message)
            reload()
          }}
        />
      ) : null}
    </div>
  )
}

function Item({ item, view, onChanged }: { item: TeacherItem; view: TeacherMaterials; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [link, setLink] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  // Items for sale are the office's to change.
  const mine = item.accessType !== "paid"
  const toAdd = view.courses.filter((c) => !item.courses.some((x) => x.id === c.id))

  async function act(run: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await run()
    } catch (e) {
      setError(said(e))
    } finally {
      setBusy(false)
      onChanged()
    }
  }

  async function open() {
    setBusy(true)
    setError(null)
    // Opened before the request: a tab opened after waiting is blocked as a pop-up.
    const tab = window.open("", "_blank")
    if (tab) tab.opener = null
    try {
      const url = item.kind === "recording" ? item.externalUrl! : (await api<{ url: string }>(`/lecturer/content/items/${item.id}/file`)).url
      if (tab) tab.location.replace(url)
      setLink(tab ? null : url)
    } catch (e) {
      tab?.close()
      setError(said(e))
    } finally {
      setBusy(false)
    }
  }

  const status = (next: "published" | "archived") => act(() => api(`/lecturer/content/items/${item.id}/status`, { method: "POST", body: { status: next } }))

  return (
    <li className="flex flex-col gap-3 rounded-lg border p-4" aria-label={item.title}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-semibold break-words">{item.title}</h2>
          <p className="text-sm text-muted-foreground">
            {[item.kind === "recording" ? "Recording" : item.kind === "file" ? "File" : "Book", accessText[item.accessType], item.price ? money(item.price) : null, ...item.branches.map((b) => b.name)]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {item.description ? <p className="text-sm break-words">{item.description}</p> : null}
        </div>
        <Badge variant={item.status === "published" ? "default" : "secondary"}>{itemStatusText[item.status]}</Badge>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {item.courses.length === 0 ? <span className="text-muted-foreground">In no course</span> : null}
        {item.courses.map((c) => (
          <span key={c.id} className="flex items-center gap-1 rounded-md border px-2 py-1">
            {c.name}
            {mine && c.mine ? (
              <button
                type="button"
                className="text-muted-foreground underline underline-offset-4 disabled:opacity-50"
                disabled={busy}
                aria-label={`Remove ${item.title} from ${c.name}`}
                onClick={() => void act(() => api(`/lecturer/content/courses/${c.id}/content/${item.id}`, { method: "DELETE" }))}
              >
                Remove
              </button>
            ) : null}
          </span>
        ))}
        {mine && toAdd.length > 0 ? (
          <select
            className={selectClass}
            value=""
            disabled={busy}
            aria-label={`Add ${item.title} to a course`}
            onChange={(e) => {
              const id = e.target.value
              if (id) void act(() => api(`/lecturer/content/courses/${id}/content`, { method: "POST", body: { contentId: item.id } }))
            }}
          >
            <option value="">Add to course…</option>
            {toAdd.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {item.hasFile || item.externalUrl ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void open()} aria-label={`Open ${item.title}`}>
            Open
          </Button>
        ) : null}
        {link ? (
          <a href={link} target="_blank" rel="noopener noreferrer" className="text-sm font-medium underline underline-offset-4">
            Open in a new tab
          </a>
        ) : null}
        {mine ? (
          <>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(true)} aria-label={`Edit ${item.title}`}>
              Edit
            </Button>
            {item.status === "published" ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void status("archived")} aria-label={`Archive ${item.title}`}>
                Archive
              </Button>
            ) : (
              <Button size="sm" disabled={busy} onClick={() => void status("published")} aria-label={`Publish ${item.title}`}>
                Publish
              </Button>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Managed by the office.</p>
        )}
      </div>
      {editing ? (
        <EditDialog
          item={item}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false)
            onChanged()
          }}
        />
      ) : null}
    </li>
  )
}

function Problem({ text }: { text?: string }) {
  return text ? <p className="text-sm text-destructive">{text}</p> : null
}

type AddErrors = { title?: string; link?: string; file?: string; courses?: string; branches?: string }

function AddDialog({ view, onClose, onSaved }: { view: TeacherMaterials; onClose: () => void; onSaved: (message: string) => void }) {
  const [kind, setKind] = useState<"file" | "recording">(view.uploadsOn ? "file" : "recording")
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [link, setLink] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [access, setAccess] = useState<"course" | "free_registered">("course")
  const [courses, setCourses] = useState<string[]>([])
  const [branches, setBranches] = useState<string[]>([])
  const [publish, setPublish] = useState(true)
  const [errors, setErrors] = useState<AddErrors>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // Kept so that pressing Save again after a failure does not send the same file twice.
  const [sent, setSent] = useState<{ file: File; id: string } | null>(null)
  const taught = [...new Map(view.courses.map((c) => [c.branchId, c.branchName])).entries()]
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])

  async function save(e: FormEvent) {
    e.preventDefault()
    const found: AddErrors = {}
    if (!title.trim()) found.title = "Enter a title."
    if (kind === "recording" && !isWebLink(link.trim())) found.link = "Enter the full web address, starting with https://."
    if (kind === "file") found.file = file ? materialProblem(file) : "Choose a file."
    if (access === "course" && courses.length === 0) found.courses = "Choose at least one course."
    if (access === "free_registered" && branches.length === 0) found.branches = "Choose at least one branch."
    setErrors(found)
    if (Object.values(found).some(Boolean)) return

    setSaving(true)
    setFailure(null)
    let id: string
    try {
      let fileId: string | undefined
      if (kind === "file") {
        fileId = sent?.file === file ? sent.id : await uploadMaterial(file!)
        setSent({ file: file!, id: fileId })
      }
      const made = await api<{ item: { id: string } }>("/lecturer/content/items", {
        method: "POST",
        body: {
          kind,
          title: title.trim(),
          description: description.trim() || undefined,
          accessType: access,
          ...(kind === "recording" ? { externalUrl: link.trim() } : { fileId }),
          ...(access === "free_registered" ? { branchIds: branches } : {}),
        },
      })
      id = made.item.id
    } catch (err) {
      setFailure(said(err))
      setSaving(false)
      return
    }
    // The item exists from here on, so the dialog closes whatever happens next: saving again would make a second one.
    try {
      for (const courseId of courses) await api(`/lecturer/content/courses/${courseId}/content`, { method: "POST", body: { contentId: id } })
      if (publish) await api(`/lecturer/content/items/${id}/status`, { method: "POST", body: { status: "published" } })
      onSaved(publish ? "Added and published." : "Saved as a draft. Students see it once you publish it.")
    } catch (err) {
      onSaved(`It was saved as a draft, but not finished: ${said(err)} Check its courses below, then publish it.`)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (!next && !saving ? onClose() : undefined)}>
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add material</DialogTitle>
          <DialogDescription>Anything for sale is added by the office.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="material-kind">Kind</Label>
            <select id="material-kind" className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as "file" | "recording")}>
              {view.uploadsOn ? <option value="file">File</option> : null}
              <option value="recording">Recording link</option>
            </select>
            {view.uploadsOn ? null : <p className="text-sm text-muted-foreground">Files cannot be uploaded yet. Please contact the office.</p>}
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="material-title">Title</Label>
            <Input id="material-title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
            <Problem text={errors.title} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="material-description">Description (optional)</Label>
            <Textarea id="material-description" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          {kind === "recording" ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="material-link">Link</Label>
              <Input id="material-link" type="url" maxLength={500} placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} />
              <Problem text={errors.link} />
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <Label htmlFor="material-file">File</Label>
              <Input id="material-file" type="file" accept={MATERIAL_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className="text-sm text-muted-foreground">{MATERIAL_HINT}</p>
              <Problem text={errors.file} />
            </div>
          )}
          <div className="flex flex-col gap-1">
            <Label htmlFor="material-access">Who can open it</Label>
            <select id="material-access" className={selectClass} value={access} onChange={(e) => setAccess(e.target.value as "course" | "free_registered")}>
              <option value="course">{accessText.course}</option>
              <option value="free_registered">{accessText.free_registered}</option>
            </select>
          </div>
          {access === "free_registered" ? (
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className="mb-1 font-medium">Branches</legend>
              {taught.map(([id, name]) => (
                <label key={id} className="flex items-center gap-2">
                  <input type="checkbox" checked={branches.includes(id)} onChange={() => setBranches(toggle(branches, id))} />
                  {name}
                </label>
              ))}
              <Problem text={errors.branches} />
            </fieldset>
          ) : null}
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="mb-1 font-medium">{access === "course" ? "Courses" : "Courses (optional)"}</legend>
            {view.courses.length === 0 ? <p className="text-muted-foreground">No courses are assigned to you yet.</p> : null}
            {view.courses.map((c) => (
              <label key={c.id} className="flex items-center gap-2">
                <input type="checkbox" checked={courses.includes(c.id)} onChange={() => setCourses(toggle(courses, c.id))} />
                {c.name} <span className="text-muted-foreground">{c.branchName}</span>
              </label>
            ))}
            <Problem text={errors.courses} />
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} />
            Publish now
          </label>
          {failure ? (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditDialog({ item, onClose, onSaved }: { item: TeacherItem; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(item.title)
  const [description, setDescription] = useState(item.description ?? "")
  const [link, setLink] = useState(item.externalUrl ?? "")
  const [errors, setErrors] = useState<AddErrors>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function save(e: FormEvent) {
    e.preventDefault()
    const found: AddErrors = {}
    if (!title.trim()) found.title = "Enter a title."
    if (item.kind === "recording" && !isWebLink(link.trim())) found.link = "Enter the full web address, starting with https://."
    setErrors(found)
    if (Object.values(found).some(Boolean)) return
    setSaving(true)
    setFailure(null)
    try {
      await api(`/lecturer/content/items/${item.id}`, {
        method: "PATCH",
        body: { title: title.trim(), description: description.trim() || null, ...(item.kind === "recording" ? { externalUrl: link.trim() } : {}) },
      })
      onSaved()
    } catch (err) {
      setFailure(said(err))
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (!next && !saving ? onClose() : undefined)}>
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit material</DialogTitle>
          <DialogDescription>To change the file itself, add it again and archive this one.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="edit-title">Title</Label>
            <Input id="edit-title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
            <Problem text={errors.title} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="edit-description">Description (optional)</Label>
            <Textarea id="edit-description" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          {item.kind === "recording" ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="edit-link">Link</Label>
              <Input id="edit-link" type="url" maxLength={500} value={link} onChange={(e) => setLink(e.target.value)} />
              <Problem text={errors.link} />
            </div>
          ) : null}
          {failure ? (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
