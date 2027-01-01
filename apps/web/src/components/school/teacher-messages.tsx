"use client"

import { useEffect, useState, type FormEvent } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Textarea } from "@workspace/ui/components/textarea"
import { ArrowLeftIcon } from "lucide-react"

import { LoadState } from "@/components/billing/billing-screen"
import { PortalPageHeader } from "@/components/portal-page-header"
import { Failure, useSend } from "@/components/school/messages"
import { Empty } from "@/components/school/shared"
import { api } from "@/lib/api-client"
import { instantText } from "@/lib/billing"
import { MESSAGES_CHANGED, type TeacherThread, type TeacherThreadList } from "@/lib/inbox"
import { useLoad } from "@/lib/use-load"

const whoIs = (t: { from: string; student: string; relation: "parent" | "student" }) => (t.relation === "parent" ? `${t.from}, parent of ${t.student}` : `${t.from}, student`)

function Conversation({ id, onBack }: { id: string; onBack: () => void }) {
  const { data, error, reload } = useLoad<TeacherThread>(`/lecturer/messages/${id}`)
  const [reply, setReply] = useState("")
  const send = useSend()
  const newest = data?.messages.at(-1)?.id

  // What is on screen has been read.
  useEffect(() => {
    if (!newest) return
    api(`/lecturer/messages/${id}/read`, { method: "POST", body: { upTo: newest } }).then(
      () => window.dispatchEvent(new Event(MESSAGES_CHANGED)),
      () => {} // It stays marked as new, and is tried again when the conversation is next opened.
    )
  }, [id, newest])

  function submit(event: FormEvent) {
    event.preventDefault()
    void send.run(async () => {
      try {
        await api(`/lecturer/messages/${id}`, { method: "POST", body: { body: reply } })
        setReply("")
      } finally {
        reload()
      }
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeftIcon data-icon="inline-start" />
          All messages
        </Button>
        <Button variant="outline" size="sm" onClick={reload}>
          Check for replies
        </Button>
      </div>
      {!data ? (
        <LoadState error={error} onRetry={reload} />
      ) : (
        <>
          <div>
            <h2 className="text-lg font-semibold break-words">{data.subject}</h2>
            <p className="text-sm text-muted-foreground">
              {whoIs(data)} · {data.course}
            </p>
            {data.parentsCanRead ? <p className="mt-1 text-sm text-muted-foreground">The student’s parents can read this conversation.</p> : null}
          </div>
          {data.hasOlder ? <p className="text-center text-xs text-muted-foreground">Only the latest 200 messages are shown.</p> : null}
          <ul className="flex flex-col gap-3">
            {data.messages.map((m) => (
              <li key={m.id} className={`flex max-w-[90%] flex-col gap-1 ${m.mine ? "ml-auto items-end" : "mr-auto items-start"}`}>
                <span className="text-xs font-medium">{m.from}</span>
                <p className={`rounded-2xl px-3.5 py-2.5 text-sm break-words whitespace-pre-wrap [overflow-wrap:anywhere] ${m.mine ? "bg-primary text-primary-foreground" : "border bg-card"}`}>{m.body}</p>
                <span className="text-xs text-muted-foreground">{instantText(m.sentAt, data.timeZone)}</span>
              </li>
            ))}
          </ul>
          {data.closed ? (
            <p className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">This conversation is closed because the course or its teacher has changed.</p>
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-2">
              <Textarea aria-label="Your reply" placeholder="Write a reply…" value={reply} maxLength={4000} rows={3} disabled={send.busy} onChange={(e) => setReply(e.target.value)} />
              <Failure text={send.error} />
              <div className="flex justify-end">
                <Button type="submit" disabled={send.busy || !reply.trim()}>
                  {send.busy ? "Sending…" : "Send reply"}
                </Button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  )
}

function Inbox({ onOpen }: { onOpen: (id: string) => void }) {
  const { data, error, reload } = useLoad<TeacherThreadList>("/lecturer/messages")
  if (!data) return <LoadState error={error} onRetry={reload} />
  if (data.threads.length === 0) return <Empty text="No student or parent has written to you yet." />
  return (
    <ul className="flex flex-col gap-2">
      {data.threads.map((t) => (
        <li key={t.id}>
          <button type="button" onClick={() => onOpen(t.id)} className="flex w-full flex-col gap-1 rounded-lg border p-4 text-left outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <span className="font-medium break-words">{t.subject}</span>
                {t.unread ? <Badge>New</Badge> : null}
              </span>
              <span className="text-xs text-muted-foreground">{instantText(t.lastActivityAt, data.timeZone)}</span>
            </span>
            <span className="text-xs text-muted-foreground">
              {whoIs(t)} · {t.course}
            </span>
            <span className="line-clamp-1 text-sm break-all text-muted-foreground">{t.lastBody}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export function TeacherMessagesScreen() {
  const [id, setId] = useState<string | null>(null)
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader title="Messages" description="Messages from your students and their parents." />
      {id ? <Conversation key={id} id={id} onBack={() => setId(null)} /> : <Inbox onOpen={setId} />}
    </main>
  )
}
