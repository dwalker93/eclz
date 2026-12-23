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
import { Label } from "@workspace/ui/components/label"
import { Textarea } from "@workspace/ui/components/textarea"

import { channelLabels, eventLabel, preview, validateTemplate } from "@/hooks/notifications/notification-view"
import type { Template } from "@/hooks/notifications/types"
import { useSaveTemplate } from "@/hooks/notifications/use-notifications"

type TemplateEditDialogProps = {
  template: Template | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (message: string) => void
}

export function TemplateEditDialog({ template, open, onOpenChange, onSaved }: TemplateEditDialogProps) {
  const [subject, setSubject] = useState("")
  const [body, setBody] = useState("")
  const [error, setError] = useState<string | null>(null)
  const save = useSaveTemplate()
  const sending = useRef(false)

  useEffect(() => {
    if (!open || !template) return
    setSubject(template.subject ?? "")
    setBody(template.body)
    setError(null)
    save.reset()
    // Only opening fills the form; a refresh must not throw away what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, template])

  if (!template) return null
  const hasSubject = template.channel !== "sms"
  const shown = error ?? save.error?.message ?? null

  function edit(set: (v: string) => void, value: string) {
    set(value)
    setError(null)
    save.reset()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!template || sending.current) return
    const r = validateTemplate(template, subject, body)
    if (r.error !== null) return setError(r.error)
    sending.current = true
    try {
      await save.mutateAsync({ event: template.event, channel: template.channel, body: r.body })
      onOpenChange(false)
      onSaved(`${eventLabel(template.event)} ${channelLabels[template.channel]} wording saved.`)
    } catch {
      // The server's message is shown in the dialog.
    } finally {
      sending.current = false
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (save.isPending ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {eventLabel(template.event)} · {channelLabels[template.channel]}
          </DialogTitle>
          <DialogDescription>Placeholders are replaced with each recipient&apos;s details.</DialogDescription>
        </DialogHeader>

        <form id="template-form" className="flex flex-col gap-4" onSubmit={submit} noValidate>
          {/* Locked while saving: an edit would clear the save's state, and its failure with it. */}
          <fieldset disabled={save.isPending} className="contents">
          {shown ? (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {shown}
            </p>
          ) : null}
          {hasSubject ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="template-subject">Subject</Label>
              <Input id="template-subject" value={subject} maxLength={200} onChange={(e) => edit(setSubject, e.target.value)} />
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="template-body">Message</Label>
            <Textarea id="template-body" rows={5} value={body} maxLength={1000} onChange={(e) => edit(setBody, e.target.value)} />
            <div className="flex flex-wrap gap-1.5">
              {template.placeholders.map((name) => (
                <Button
                  key={name}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 rounded-full px-2 font-mono text-[11px]"
                  onClick={() => edit(setBody, `${body}${body === "" || /\s$/.test(body) ? "" : " "}{{${name}}}`)}
                >
                  {`{{${name}}}`}
                </Button>
              ))}
            </div>
            {template.channel === "sms" ? (
              <p className="text-xs text-muted-foreground">{body.length} characters. Long messages are charged as several SMS.</p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Preview with example values</span>
            <div className="rounded-lg border bg-muted/20 px-4 py-3 text-sm">
              {hasSubject ? <p className="font-medium">{preview(subject)}</p> : null}
              <p className="whitespace-pre-line">{preview(body)}</p>
            </div>
          </div>
          </fieldset>
        </form>

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={save.isPending}
            onClick={() => {
              edit(setSubject, template.defaultSubject ?? "")
              setBody(template.defaultBody)
            }}
          >
            Use built-in wording
          </Button>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="template-form" disabled={save.isPending}>
            {save.isPending ? "Saving" : "Save wording"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
