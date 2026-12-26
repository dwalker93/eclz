"use client"

import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"

import { ContentFormDialog } from "@/components/content/content-form-dialog"
import {
  ContentAccessBadge,
  ContentKindBadge,
  ContentStatusBadge,
} from "@/components/content/content-status-badge"
import { OpenFileButton } from "@/components/files/open-file-button"
import { attachableCourses, fileSizeText, fileTypeLabel, statusMove } from "@/hooks/content/content-view"
import type { ContentDetail, ContentOptions } from "@/hooks/content/types"
import {
  useAddContentBranch,
  useAddSection,
  useAttachContent,
  useContentDetail,
  useContentStatus,
  useDetachContent,
} from "@/hooks/content/use-content"
import { money } from "@/hooks/payouts/payout-view"

type Props = {
  itemId: string | null
  options: ContentOptions
  onClose: () => void
  onDone: (message: string) => void
}

/** One item: its details, the branches it is listed in and the courses it is in. */
export function ContentItemSheet({ itemId, options, onClose, onDone }: Props) {
  const headerRef = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const query = useContentDetail(itemId)
  const item = query.data

  useEffect(() => setEditing(false), [itemId])

  return (
    <Sheet open={itemId !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
      >
        <SheetHeader ref={headerRef} tabIndex={-1} className="border-b p-6 pr-14 outline-none">
          <SheetTitle className="text-lg">{item ? item.title : "Content"}</SheetTitle>
          <SheetDescription>{item ? item.lecturerName : "Details of the item"}</SheetDescription>
        </SheetHeader>

        {query.isError ? (
          <div role="alert" className="flex items-center gap-3 p-6 text-sm text-destructive">
            <p>{query.error.message}</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </div>
        ) : null}

        {item ? (
          // Keyed so that nothing typed or said about one item carries to another.
          <Body key={item.id} item={item} options={options} onEdit={() => setEditing(true)} onDone={onDone} />
        ) : query.isError ? null : (
          <div className="p-6">
            <Skeleton className="h-32 w-full" />
          </div>
        )}

        {item ? (
          <ContentFormDialog
            open={editing}
            onOpenChange={setEditing}
            options={options}
            item={item}
            onSaved={onDone}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function Body({
  item,
  options,
  onEdit,
  onDone,
}: {
  item: ContentDetail
  options: ContentOptions
  onEdit: () => void
  onDone: (message: string) => void
}) {
  const [error, setError] = useState<string | null>(null)
  const [branchId, setBranchId] = useState("")
  const [courseId, setCourseId] = useState("")
  const [sectionId, setSectionId] = useState("")
  const [sectionTitle, setSectionTitle] = useState("")
  const setStatus = useContentStatus()
  const addBranch = useAddContentBranch()
  const addSection = useAddSection()
  const attach = useAttachContent()
  const detach = useDetachContent()
  const busy = [setStatus, addBranch, addSection, attach, detach].some((m) => m.isPending)

  const move = statusMove(item.status)
  const branchChoices = options.branches
    .filter((b) => !item.branches.some((x) => x.id === b.id))
    .map((b) => ({ value: b.id, label: b.name }))
  const courses = attachableCourses(options.courses, item.placements)
  const course = courses.find((c) => c.id === courseId)
  const courseChoices = courses.map((c) => ({
    value: c.id,
    label: `${c.name} · ${options.branches.find((b) => b.id === c.branchId)?.name ?? ""}`,
  }))
  const sectionChoices = [
    { value: "", label: "No section" },
    ...(course?.sections.map((s) => ({ value: s.id, label: s.title })) ?? []),
  ]

  async function run(action: () => Promise<unknown>, done: string) {
    setError(null)
    try {
      await action()
      onDone(done)
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work.")
    }
  }

  function createSection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const title = sectionTitle.trim()
    if (!course || !title || busy) return
    void run(async () => {
      const { section } = await addSection.mutateAsync({ courseId: course.id, title })
      setSectionTitle("")
      setSectionId(section.id)
    }, `Section “${title}” added to ${course.name}.`)
  }

  return (
    <div className="flex flex-col gap-6 p-6 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <ContentKindBadge kind={item.kind} />
        <ContentAccessBadge accessType={item.accessType} />
        <ContentStatusBadge status={item.status} />
        {item.price ? <span className="font-medium tabular-nums">{money(item.price)}</span> : null}
      </div>

      {item.description ? <p className="whitespace-pre-wrap">{item.description}</p> : null}

      {item.externalUrl ? (
        <p className="break-all">
          <span className="text-muted-foreground">Link: </span>
          <a href={item.externalUrl} target="_blank" rel="noreferrer noopener" className="underline underline-offset-4">
            {item.externalUrl}
          </a>
        </p>
      ) : null}
      {item.fileType ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-muted-foreground">
            File: {fileTypeLabel(item.fileType)}
            {item.fileSize !== null ? `, ${fileSizeText(item.fileSize)}` : ""}
          </p>
          <OpenFileButton path={`/admin/content/items/${item.id}/file`} label="Open file" />
        </div>
      ) : null}

      {item.canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onEdit} disabled={busy}>
            Edit
          </Button>
          <Button
            size="sm"
            variant={move.to === "archived" ? "outline" : "default"}
            disabled={busy}
            onClick={() =>
              void run(
                () => setStatus.mutateAsync({ id: item.id, status: move.to }),
                move.to === "published" ? "Published." : "Archived."
              )
            }
          >
            {move.label}
          </Button>
        </div>
      ) : (
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-muted-foreground">
          Only someone who manages every branch this is listed in can edit, publish or archive it.
        </p>
      )}

      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="content-sheet-branches" className="flex flex-col gap-3 border-t pt-4">
        <h3 id="content-sheet-branches" className="font-medium">
          Branches
        </h3>
        <p>{item.branches.length ? item.branches.map((b) => b.name).join(", ") : "Not listed in any branch."}</p>
        {item.canManage && branchChoices.length ? (
          <div className="flex flex-wrap items-center gap-2">
            <Select items={branchChoices} value={branchId} onValueChange={(v) => setBranchId(v ?? "")} disabled={busy}>
              <SelectTrigger aria-label="Branch to add" className="w-48">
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
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !branchChoices.some((o) => o.value === branchId)}
              onClick={() =>
                void run(async () => {
                  await addBranch.mutateAsync({ id: item.id, branchId })
                  setBranchId("")
                }, "Branch added.")
              }
            >
              Add branch
            </Button>
            <p className="w-full text-xs text-muted-foreground">A branch can’t be removed after it is added.</p>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="content-sheet-courses" className="flex flex-col gap-3 border-t pt-4">
        <h3 id="content-sheet-courses" className="font-medium">
          Courses
        </h3>
        {item.placements.length === 0 ? (
          <p className="text-muted-foreground">Not in any course.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {item.placements.map((p) => (
              <li key={p.courseId} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="font-medium">{p.courseName}</p>
                  <p className="text-xs text-muted-foreground">{p.sectionTitle ?? "No section"}</p>
                </div>
                {p.canRemove ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`Remove from ${p.courseName}`}
                    onClick={() =>
                      void run(
                        () => detach.mutateAsync({ courseId: p.courseId, contentId: item.id }),
                        `Removed from ${p.courseName}.`
                      )
                    }
                  >
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {courses.length ? (
          <div className="flex flex-col gap-3 rounded-lg border p-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="content-course">Add to a course</Label>
              <Select
                items={courseChoices}
                value={courseId}
                onValueChange={(v) => {
                  setCourseId(v ?? "")
                  setSectionId("")
                }}
                disabled={busy}
              >
                <SelectTrigger id="content-course" className="w-full">
                  <SelectValue placeholder="Choose a course" />
                </SelectTrigger>
                <SelectContent>
                  {courseChoices.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {course ? (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="content-section">Section</Label>
                  <Select
                    items={sectionChoices}
                    value={sectionId}
                    onValueChange={(v) => setSectionId(v ?? "")}
                    disabled={busy}
                  >
                    <SelectTrigger id="content-section" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {sectionChoices.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <form className="flex items-end gap-2" onSubmit={createSection}>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Label htmlFor="content-new-section">New section</Label>
                    <Input
                      id="content-new-section"
                      value={sectionTitle}
                      maxLength={200}
                      onChange={(e) => setSectionTitle(e.target.value)}
                    />
                  </div>
                  <Button type="submit" variant="outline" size="sm" disabled={busy || !sectionTitle.trim()}>
                    Add section
                  </Button>
                </form>
              </>
            ) : null}
            <Button
              size="sm"
              className="w-fit"
              disabled={busy || !course}
              onClick={() =>
                course
                  ? void run(async () => {
                      await attach.mutateAsync({
                        courseId: course.id,
                        contentId: item.id,
                        sectionId: sectionId || null,
                      })
                      setCourseId("")
                    }, `Added to ${course.name}.`)
                  : undefined
              }
            >
              Add to course
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  )
}
