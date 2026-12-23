"use client"

import { useEffect, useRef, useState } from "react"
import type { FormEvent, ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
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
import { Textarea } from "@workspace/ui/components/textarea"
import { MegaphoneIcon, PlusIcon, Trash2Icon } from "lucide-react"

import {
  addTarget,
  draftOf,
  emptyDraft,
  MAX_TARGETS,
  targetsForNewBranch,
  validateEdit,
  validateNew,
  type DraftErrors,
  type NoticeDraft,
} from "@/hooks/notices/notice-form"
import { audienceHints, audienceTypeLabels, branchLabel, GLOBAL } from "@/hooks/notices/notice-view"
import type { AudienceType, NoticeChoices, NoticeRow } from "@/hooks/notices/types"
import { useCreateNotice, useNoticeStudents, useUpdateNotice } from "@/hooks/notices/use-notices"

type NoticeFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** null = a new notice. */
  notice: NoticeRow | null
  choices: NoticeChoices
  onSaved: (message: string) => void
}

const audienceTypeItems = (Object.keys(audienceTypeLabels) as AudienceType[]).map((value) => ({ value, label: audienceTypeLabels[value] }))

function newDraft(choices: NoticeChoices): NoticeDraft {
  // A branch manager cannot write for all branches, so the form starts in their first open branch.
  return { ...emptyDraft, branch: choices.allBranches ? GLOBAL : (choices.branches.find((b) => b.isActive)?.id ?? "") }
}

export function NoticeFormDialog({ open, onOpenChange, notice, choices, onSaved }: NoticeFormDialogProps) {
  const [form, setForm] = useState<NoticeDraft>(emptyDraft)
  /** What the edit dialog opened with: only fields that differ from it are sent. */
  const [opened, setOpened] = useState<NoticeDraft>(emptyDraft)
  const [targetType, setTargetType] = useState<AudienceType>("all")
  const [targetRef, setTargetRef] = useState("")
  const [studentSearch, setStudentSearch] = useState("")
  const [search, setSearch] = useState("")
  const [errors, setErrors] = useState<DraftErrors>({})
  const create = useCreateNotice()
  const update = useUpdateNotice()
  const sending = useRef(false)
  const pending = create.isPending || update.isPending
  const failure = create.error ?? update.error

  // Reset when the dialog opens, not when a refresh brings new choices or a new copy of the notice: that would throw away what is being typed.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open && !wasOpen.current) {
      const draft = notice ? draftOf(notice, choices.timezone) : newDraft(choices)
      setForm(draft)
      setOpened(draft)
      setTargetType("all")
      setTargetRef("")
      setStudentSearch("")
      setErrors({})
      create.reset()
      update.reset()
    }
    wasOpen.current = open
  }, [open, notice, choices, create, update])

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(studentSearch), 300)
    return () => window.clearTimeout(timer)
  }, [studentSearch])

  const branchId = form.branch === GLOBAL ? null : form.branch
  const students = useNoticeStudents(branchId, search, open && !notice && targetType === "student")

  function change(patch: Partial<NoticeDraft>) {
    setForm((previous) => ({ ...previous, ...patch }))
    setErrors({})
    create.reset()
    update.reset()
  }

  const branchItems = [
    ...(choices.allBranches ? [{ value: GLOBAL, label: "All branches" }] : []),
    ...choices.branches.filter((b) => b.isActive).map((b) => ({ value: b.id, label: b.name })),
  ]
  const branchName = new Map(choices.branches.map((b) => [b.id, b.name]))
  const refItems = (
    targetType === "role"
      ? choices.roles
      : targetType === "grade"
        ? choices.grades
        : targetType === "course"
          ? choices.courses
              .filter((c) => !branchId || c.branchId === branchId)
              .map((c) => ({ id: c.id, name: branchId ? c.name : `${c.name} · ${branchName.get(c.branchId) ?? ""}` }))
          : []
  ).map((x) => ({ value: x.id, label: x.name }))

  // "Everyone" replaces the others, so it can always be added.
  const full = form.targets.length >= MAX_TARGETS

  function add(id: string | null, label: string) {
    change({ targets: addTarget(form.targets, { type: targetType, id, label }) })
    setTargetRef("")
    setStudentSearch("")
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    let send: () => Promise<unknown>
    let done: string
    if (notice) {
      const r = validateEdit(form, opened, notice.publishedAt, choices.timezone)
      if (r.errors) return setErrors(r.errors)
      if (Object.keys(r.body).length === 0) return onOpenChange(false)
      send = () => update.mutateAsync({ id: notice.id, body: r.body })
      done = "Notice updated."
    } else {
      const r = validateNew(form, choices.timezone, new Date())
      if (r.errors) return setErrors(r.errors)
      send = () => create.mutateAsync(r.body)
      done = r.body.publishAt ? "Notice scheduled." : "Notice published."
    }
    sending.current = true
    try {
      await send()
      onOpenChange(false)
      onSaved(done)
    } catch {
      // The server's message is shown in the dialog.
    } finally {
      sending.current = false
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (pending ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MegaphoneIcon className="size-4" aria-hidden="true" />
            {notice ? "Edit notice" : "New notice"}
          </DialogTitle>
          <DialogDescription>
            {notice
              ? "You can change the title, the text and the expiry. To change who sees it, delete the notice and write a new one."
              : `Times are in ${choices.timezone}. Publishing sends no SMS, email or in-app alert.`}
          </DialogDescription>
        </DialogHeader>

        <form id="notice-form" className="flex flex-col gap-4" onSubmit={submit} noValidate>
          {/* Locked while saving: an edit would clear the save's state, and its failure with it. */}
          <fieldset disabled={pending} className="contents">
          {failure ? (
            <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {failure.message}
            </div>
          ) : null}

          <Field label="Title" htmlFor="notice-title" error={errors.title}>
            <Input id="notice-title" value={form.title} maxLength={200} onChange={(e) => change({ title: e.target.value })} />
          </Field>
          <Field label="Notice" htmlFor="notice-body" error={errors.body}>
            <Textarea id="notice-body" rows={6} value={form.body} maxLength={10000} onChange={(e) => change({ body: e.target.value })} />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {notice ? null : (
              <>
                <Field label="Branch" htmlFor="notice-branch">
                  <Select
                    items={branchItems}
                    value={form.branch}
                    onValueChange={(value) => {
                      change({ branch: value ?? GLOBAL, targets: targetsForNewBranch(form.targets) })
                      setTargetRef("")
                    }}
                  >
                    <SelectTrigger id="notice-branch" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {branchItems.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Publish" htmlFor="notice-publish">
                  <Select
                    items={[
                      { value: "now", label: "Now" },
                      { value: "schedule", label: "At a later time" },
                    ]}
                    value={form.publish}
                    onValueChange={(value) => change({ publish: value === "schedule" ? "schedule" : "now" })}
                  >
                    <SelectTrigger id="notice-publish" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="now">Now</SelectItem>
                      <SelectItem value="schedule">At a later time</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                {form.publish === "schedule" ? (
                  <Field label="Publish at" htmlFor="notice-publish-at" error={errors.publishAt}>
                    <Input id="notice-publish-at" type="datetime-local" value={form.publishAt} onChange={(e) => change({ publishAt: e.target.value })} />
                  </Field>
                ) : null}
              </>
            )}
            <Field label="Expires at (optional)" htmlFor="notice-expires-at" error={errors.expiresAt}>
              <Input id="notice-expires-at" type="datetime-local" value={form.expiresAt} onChange={(e) => change({ expiresAt: e.target.value })} />
            </Field>
          </div>

          {notice ? (
            <p className="text-xs text-muted-foreground">
              {branchLabel(notice)} · {notice.targets.map((t) => t.label).join(", ")}
            </p>
          ) : (
            <section className="flex flex-col gap-2">
              <span className="text-sm font-medium">Who sees it</span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
                <Select
                  items={audienceTypeItems}
                  value={targetType}
                  onValueChange={(value) => {
                    setTargetType((value ?? "all") as AudienceType)
                    setTargetRef("")
                    setStudentSearch("")
                  }}
                >
                  <SelectTrigger className="w-full" aria-label="Audience type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {audienceTypeItems.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {targetType === "all" ? (
                  <Button type="button" variant="outline" onClick={() => add(null, "Everyone")}>
                    <PlusIcon data-icon="inline-start" />
                    Add everyone
                  </Button>
                ) : targetType === "student" ? (
                  <Input
                    type="search"
                    aria-label="Find a student"
                    placeholder="Name or student number"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                  />
                ) : (
                  <div className="flex gap-2">
                    <Select items={refItems} value={targetRef} onValueChange={(value) => setTargetRef(value ?? "")}>
                      <SelectTrigger className="w-full min-w-0" aria-label="Choose who">
                        <SelectValue placeholder={refItems.length === 0 ? "Nothing to choose" : "Select"} />
                      </SelectTrigger>
                      <SelectContent>
                        {refItems.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!targetRef || full}
                      onClick={() => add(targetRef, refItems.find((o) => o.value === targetRef)?.label ?? "")}
                    >
                      <PlusIcon data-icon="inline-start" />
                      Add
                    </Button>
                  </div>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{audienceHints[targetType]}</p>
              {full ? <p className="text-xs text-muted-foreground">A notice can have at most {MAX_TARGETS} audiences. Remove one to add another.</p> : null}

              {targetType === "student" && search === studentSearch && search.trim().length >= 2 ? (
                students.error ? (
                  <p role="alert" className="text-xs text-destructive">{students.error.message}</p>
                ) : students.data ? (
                  students.data.students.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No student matches.</p>
                  ) : (
                    <ul className="max-h-40 overflow-y-auto rounded-lg border">
                      {students.data.students.map((s) => (
                        <li key={s.id}>
                          <button
                            type="button"
                            className="w-full px-3 py-1.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                            disabled={full}
                            onClick={() => add(s.id, `${s.name} · ${s.studentNo}`)}
                          >
                            {s.name} · {s.studentNo}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )
                ) : (
                  <p className="text-xs text-muted-foreground">Searching…</p>
                )
              ) : null}

              {form.targets.length > 0 ? (
                <ul className="flex flex-col divide-y rounded-lg border">
                  {form.targets.map((target) => (
                    <li key={`${target.type}:${target.id}`} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <Badge variant="outline" className="shrink-0 rounded-full text-muted-foreground">
                          {audienceTypeLabels[target.type]}
                        </Badge>
                        <span className="truncate text-sm">{target.label}</span>
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Remove ${target.label}`}
                        onClick={() => change({ targets: form.targets.filter((t) => t !== target) })}
                      >
                        <Trash2Icon aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {errors.targets ? <p className="text-xs text-destructive">{errors.targets}</p> : null}
            </section>
          )}
          </fieldset>
        </form>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="notice-form" disabled={pending}>
            {pending ? "Saving" : notice ? "Save changes" : form.publish === "schedule" ? "Schedule notice" : "Publish notice"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Field({ label, htmlFor, error, children }: { label: string; htmlFor: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  )
}
