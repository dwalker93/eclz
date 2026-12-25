"use client"

import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"

import { Avatar, AvatarFallback } from "@workspace/ui/components/avatar"
import { Button } from "@workspace/ui/components/button"
import { Checkbox } from "@workspace/ui/components/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { Textarea } from "@workspace/ui/components/textarea"
import { cn } from "@workspace/ui/lib/utils"
import { SearchIcon, XIcon } from "lucide-react"

import { useCourses } from "@/hooks/courses/use-courses"
import { initials, LIMITS, newThreadErrors } from "@/hooks/messages/message-view"
import type { StaffOption } from "@/hooks/messages/types"
import { useCreateThread, useStaff } from "@/hooks/messages/use-messages"

type StartThreadDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (id: string) => void
}

export function StartThreadDialog({ open, onOpenChange, onCreated }: StartThreadDialogProps) {
  const [subject, setSubject] = useState("")
  const [courseId, setCourseId] = useState("none")
  const [chosen, setChosen] = useState<StaffOption[]>([])
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [body, setBody] = useState("")
  const [errors, setErrors] = useState<string[]>([])
  const create = useCreateThread()
  const sending = useRef(false)
  const people = useStaff(search, open)
  const courses = useCourses()
  const courseItems = [{ value: "none", label: "No course" }, ...(courses.data ?? []).map((c) => ({ value: c.id, label: `${c.name} · ${c.branch.name}` }))]

  useEffect(() => {
    if (!open) return
    setSubject("")
    setCourseId("none")
    setChosen([])
    setInput("")
    setSearch("")
    setBody("")
    setErrors([])
    create.reset()
    // Only when the dialog opens: the draft survives a refused save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), 300)
    return () => clearTimeout(timer)
  }, [input])

  const toggle = (person: StaffOption, checked: boolean) => setChosen((previous) => [...previous.filter((p) => p.id !== person.id), ...(checked ? [person] : [])])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    const draft = { subject, courseId: courseId === "none" ? null : courseId, participantIds: chosen.map((p) => p.id), body }
    const found = newThreadErrors(draft)
    // An earlier refusal from the server would otherwise be shown in place of what is wrong now.
    create.reset()
    setErrors(found)
    if (found.length > 0) return
    sending.current = true
    try {
      const made = await create.mutateAsync(draft)
      onOpenChange(false)
      onCreated(made.id)
    } catch {
      // Shown from the mutation's error below.
    } finally {
      sending.current = false
    }
  }

  const shownErrors = create.error ? [create.error.message] : errors

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-1 overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Start a conversation</DialogTitle>
          <DialogDescription>Only the people you choose can read it, and they cannot be changed later. No email or SMS is sent.</DialogDescription>
        </DialogHeader>

        <form id="start-thread-form" className="flex flex-col gap-5" onSubmit={submit} noValidate>
          {shownErrors.length > 0 ? (
            <div role="alert" className="flex flex-col gap-1 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {shownErrors.map((error) => (
                <span key={error}>{error}</span>
              ))}
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="thread-subject">Subject</Label>
            <Input id="thread-subject" value={subject} maxLength={LIMITS.subject} onChange={(event) => setSubject(event.target.value)} placeholder="e.g. Grade 11 revision timetable" />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="thread-course">Course (optional)</Label>
            <Select items={courseItems} value={courseId} onValueChange={(value) => setCourseId(value ?? "none")}>
              <SelectTrigger id="thread-course" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {courseItems.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="thread-people">Staff</Label>
              <span className="text-xs text-muted-foreground">{chosen.length} selected</span>
            </div>

            {chosen.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {chosen.map((person) => (
                  <Button key={person.id} type="button" variant="outline" size="sm" className="h-7 gap-1 rounded-full pr-1.5 pl-2.5" onClick={() => toggle(person, false)}>
                    {person.name}
                    <XIcon className="size-3.5" aria-hidden="true" />
                    <span className="sr-only">Remove {person.name}</span>
                  </Button>
                ))}
              </div>
            ) : null}

            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input id="thread-people" value={input} maxLength={100} onChange={(event) => setInput(event.target.value)} placeholder="Search by name or email" className="pl-8" />
            </div>

            <div className="max-h-64 overflow-y-auto rounded-lg border">
              {(people.data ?? []).map((person) => {
                const checked = chosen.some((p) => p.id === person.id)
                return (
                  <label key={person.id} className={cn("flex cursor-pointer items-center gap-3 border-b px-3 py-2.5 last:border-b-0 hover:bg-muted/60", checked && "bg-muted/40")}>
                    <Checkbox checked={checked} onCheckedChange={(value) => toggle(person, Boolean(value))} />
                    <Avatar className="size-8">
                      <AvatarFallback className="text-xs">{initials(person.name)}</AvatarFallback>
                    </Avatar>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-medium">{person.name}</span>
                      <span className="truncate text-xs text-muted-foreground">{[person.roles.join(", ").replaceAll("_", " "), person.branches.join(", ")].filter(Boolean).join(" · ")}</span>
                    </span>
                  </label>
                )
              })}
              {people.data?.length === 0 ? <p className="px-4 py-6 text-center text-sm text-muted-foreground">No staff match.</p> : null}
              {people.isPending ? <p className="px-4 py-6 text-center text-sm text-muted-foreground">Loading staff…</p> : null}
              {people.error ? <p role="alert" className="px-4 py-6 text-center text-sm text-destructive">{people.error.message}</p> : null}
            </div>
            {people.data && people.data.length >= 30 ? <p className="text-xs text-muted-foreground">Showing the first 30. Search to find others.</p> : null}
          </section>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="thread-first-message">First message (optional)</Label>
            <Textarea id="thread-first-message" value={body} maxLength={LIMITS.body} onChange={(event) => setBody(event.target.value)} rows={4} />
          </div>
        </form>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="start-thread-form" disabled={create.isPending}>
            {create.isPending ? "Starting…" : "Start conversation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
