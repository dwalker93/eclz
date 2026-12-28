"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Textarea } from "@workspace/ui/components/textarea"
import { ArrowLeftIcon, PlusIcon } from "lucide-react"

import { LoadState } from "@/components/billing/billing-screen"
import { PortalPageHeader } from "@/components/portal-page-header"
import type { Audience } from "@/components/school/notices"
import { Empty, selectClass } from "@/components/school/shared"
import { api } from "@/lib/api-client"
import { instantText } from "@/lib/billing"
import { MESSAGES_CHANGED, type FamilyOptions, type FamilyThread, type FamilyThreadList } from "@/lib/inbox"
import { useLoad } from "@/lib/use-load"

const MAX_BODY = 4000

/** Sends once: a second press while the first is on its way does nothing, and a refusal keeps what was typed. */
function useSend() {
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function run(task: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await task()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send. Try again.")
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  return { busy, error, run }
}

const Failure = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="text-sm text-destructive">
      {text}
    </p>
  ) : null

function NewMessage({ who, onSent, onCancel }: { who: Audience; onSent: (id: string) => void; onCancel: () => void }) {
  const { data, error, reload } = useLoad<FamilyOptions>(`/${who}/messages/options`)
  const [picked, setPicked] = useState("")
  const [pickedBranch, setPickedBranch] = useState("")
  const [subject, setSubject] = useState("")
  const [body, setBody] = useState("")
  const send = useSend()

  if (!data) return <LoadState error={error} onRetry={reload} />
  const child = data.children.find((c) => c.id === picked) ?? data.children[0]
  const branch = child?.branches.find((b) => b.id === pickedBranch) ?? child?.branches[0]
  if (!child || !branch) return <Empty text="There is no branch office to write to yet. Please contact the institute." />

  function submit(event: FormEvent) {
    event.preventDefault()
    void send.run(async () => {
      const made = await api<{ id: string }>(`/${who}/messages`, { method: "POST", body: { studentId: child!.id, branchId: branch!.id, subject, body } })
      onSent(made.id)
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg border p-4">
      <h2 className="font-medium">New message to the office</h2>
      {who === "parent" ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="message-child">About</Label>
          <select id="message-child" className={selectClass} value={child.id} onChange={(e) => setPicked(e.target.value)}>
            {data.children.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {child.branches.length > 1 ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="message-branch">Branch</Label>
          <select id="message-branch" className={selectClass} value={branch.id} onChange={(e) => setPickedBranch(e.target.value)}>
            {child.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">To the {branch.name} office.</p>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="message-subject">Subject</Label>
        <Input id="message-subject" value={subject} maxLength={200} required onChange={(e) => setSubject(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="message-body">Message</Label>
        <Textarea id="message-body" value={body} maxLength={MAX_BODY} rows={5} required onChange={(e) => setBody(e.target.value)} />
      </div>
      <Failure text={send.error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={send.busy || !subject.trim() || !body.trim()}>
          {send.busy ? "Sending…" : "Send message"}
        </Button>
      </div>
    </form>
  )
}

function Conversation({ who, id, onBack }: { who: Audience; id: string; onBack: () => void }) {
  const { data, error, reload } = useLoad<FamilyThread>(`/${who}/messages/${id}`)
  const [reply, setReply] = useState("")
  const send = useSend()
  const newest = data?.messages.at(-1)?.id

  // What is on screen has been read.
  useEffect(() => {
    if (!newest) return
    api(`/${who}/messages/${id}/read`, { method: "POST", body: { upTo: newest } }).then(
      () => window.dispatchEvent(new Event(MESSAGES_CHANGED)),
      () => {} // It stays marked as new, and is tried again when the conversation is next opened.
    )
  }, [who, id, newest])

  function submit(event: FormEvent) {
    event.preventDefault()
    void send.run(async () => {
      await api(`/${who}/messages/${id}`, { method: "POST", body: { body: reply } })
      setReply("")
      reload()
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
              {data.branch} office · about {data.student}
            </p>
          </div>
          {data.hasOlder ? <p className="text-center text-xs text-muted-foreground">Only the latest 200 messages are shown.</p> : null}
          <ul className="flex flex-col gap-3">
            {data.messages.map((m) => (
              <li key={m.id} className={`flex max-w-[90%] flex-col gap-1 ${m.mine ? "ml-auto items-end" : "mr-auto items-start"}`}>
                <span className="text-xs font-medium">{m.mine ? "You" : `${data.branch} office`}</span>
                <p className={`rounded-2xl px-3.5 py-2.5 text-sm break-words whitespace-pre-wrap [overflow-wrap:anywhere] ${m.mine ? "bg-primary text-primary-foreground" : "border bg-card"}`}>{m.body}</p>
                <span className="text-xs text-muted-foreground">{instantText(m.sentAt, data.timeZone)}</span>
              </li>
            ))}
          </ul>
          <form onSubmit={submit} className="flex flex-col gap-2">
            <Textarea aria-label="Your reply" placeholder="Write a reply…" value={reply} maxLength={MAX_BODY} rows={3} onChange={(e) => setReply(e.target.value)} />
            <Failure text={send.error} />
            <div className="flex justify-end">
              <Button type="submit" disabled={send.busy || !reply.trim()}>
                {send.busy ? "Sending…" : "Send reply"}
              </Button>
            </div>
          </form>
        </>
      )}
    </div>
  )
}

function Inbox({ who, onOpen }: { who: Audience; onOpen: (id: string) => void }) {
  const { data, error, reload } = useLoad<FamilyThreadList>(`/${who}/messages`)
  if (!data) return <LoadState error={error} onRetry={reload} />
  if (data.threads.length === 0) return <Empty text="You have no messages yet." />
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
              {t.branch} office · about {t.student}
            </span>
            <span className="line-clamp-1 text-sm break-all text-muted-foreground">{t.lastBody}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export function MessagesScreen({ who }: { who: Audience }) {
  const [view, setView] = useState<{ writing: boolean; id: string | null }>({ writing: false, id: null })
  const list = () => setView({ writing: false, id: null })
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader
        title="Messages"
        description="Write to your branch office and read their replies."
        actions={
          !view.writing && !view.id ? (
            <Button onClick={() => setView({ writing: true, id: null })}>
              <PlusIcon data-icon="inline-start" />
              New message
            </Button>
          ) : undefined
        }
      />
      {view.writing ? (
        <NewMessage who={who} onCancel={list} onSent={(id) => setView({ writing: false, id })} />
      ) : view.id ? (
        <Conversation key={view.id} who={who} id={view.id} onBack={list} />
      ) : (
        <Inbox who={who} onOpen={(id) => setView({ writing: false, id })} />
      )}
    </main>
  )
}
