"use client"

import { useEffect, useRef, useState } from "react"
import type { KeyboardEvent } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Separator } from "@workspace/ui/components/separator"
import { Textarea } from "@workspace/ui/components/textarea"
import { cn } from "@workspace/ui/lib/utils"
import { ArrowLeftIcon, BookOpenIcon, MailIcon, SendIcon } from "lucide-react"

import { clockTime, dayHeading, groupByDay, officeSummary, LIMITS, MAX_LIMIT, MESSAGE_STEP, moreLimit } from "@/hooks/messages/message-view"
import { useMarkRead, useMarkUnread, useSendMessage, useThread } from "@/hooks/messages/use-messages"

type ThreadViewProps = {
  id: string
  accountId: string | null
  draft: string
  onDraft: (value: string) => void
  onSent: (id: string, body: string) => void
  onBack: () => void
}

/** One conversation. Mounted with the conversation's id as its key, so nothing here carries over to another one. */
export function ThreadView({ id, accountId, draft, onDraft, onSent, onBack }: ThreadViewProps) {
  const [limit, setLimit] = useState(MESSAGE_STEP)
  const query = useThread(id, limit)
  const { send, busy, isBusy } = useSendMessage(id)
  const markRead = useMarkRead()
  const markUnread = useMarkUnread()
  const listRef = useRef<HTMLDivElement>(null)
  const marked = useRef<string | null>(null)
  const leaving = useRef(false)
  // Counts failed attempts to mark unread, so that reading resumes for what arrived while one was tried.
  const [resumed, setResumed] = useState(0)
  const thread = query.data
  const newest = thread?.messages.at(-1)?.id ?? null

  useEffect(() => {
    // Until the account is known the messages are not on screen, so nothing has been read.
    if (!newest || !accountId) return
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
    // Once per newest message: what is on screen has been read. A failure is retried when the next message arrives or the thread is reopened.
    if (marked.current !== newest && !leaving.current) {
      marked.current = newest
      markRead.mutate({ id, upTo: newest })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, newest, accountId, resumed])

  async function submit() {
    const body = draft.trim()
    if (!body || isBusy()) return
    try {
      await send.mutateAsync(body)
      onSent(id, draft)
    } catch {
      // The draft stays; the reason shows under the box.
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  const back = (
    <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={onBack} aria-label="Back to inbox">
      <ArrowLeftIcon />
    </Button>
  )

  // Without the account, "mine" and "theirs" cannot be told apart.
  if (!thread || !accountId) {
    return (
      <div className="flex min-h-[420px] flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        {back}
        {query.error ? (
          <p role="alert" className="text-sm text-destructive">{query.error.message}</p>
        ) : (
          <p className="text-sm text-muted-foreground">Loading conversation…</p>
        )}
      </div>
    )
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-start gap-2.5">
          {back}
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="truncate text-sm font-semibold sm:text-base">{thread.subject}</h2>
            <p className="text-xs text-muted-foreground">
              {thread.office
                ? `To the ${thread.office.branch} office from ${officeSummary(thread.office)}. Everyone who answers that branch can read this; the family sees replies as from the office.`
                : thread.participants.map((p) => (p.id === accountId ? "You" : p.name)).join(", ")}
            </p>
            {thread.course ? (
              <Badge variant="outline" className="mt-0.5 w-fit gap-1 rounded-full text-[10px] font-normal text-muted-foreground">
                <BookOpenIcon className="size-2.5" aria-hidden="true" />
                {thread.course.name}
              </Badge>
            ) : null}
          </div>
        </div>
        {thread.hasIncoming ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={markUnread.isPending}
            // Leaving the conversation keeps it unread: staying would mark it read again.
            onClick={() => {
              // Nothing more is marked read from here, or a message arriving meanwhile would undo this.
              leaving.current = true
              markUnread.mutate(id, {
                onSuccess: onBack,
                onError: () => {
                  leaving.current = false
                  setResumed((n) => n + 1)
                },
              })
            }}
          >
            <MailIcon data-icon="inline-start" />
            Mark as unread
          </Button>
        ) : null}
        {markUnread.error ? <p role="alert" className="w-full text-sm text-destructive">{markUnread.error.message}</p> : null}
      </div>

      <div ref={listRef} className="max-h-[55dvh] min-h-0 flex-1 overflow-y-auto bg-muted/10 px-4 py-5 sm:px-6 lg:max-h-none">
        {thread.hasOlder ? (
          <div className="mb-4 flex justify-center">
            {limit < MAX_LIMIT ? (
              <Button variant="outline" size="sm" onClick={() => setLimit((n) => moreLimit(n, MESSAGE_STEP))} disabled={query.isPlaceholderData}>
                Load earlier messages
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">Only the latest {MAX_LIMIT.toLocaleString("en-GB")} messages can be shown.</p>
            )}
          </div>
        ) : null}
        {thread.messages.length === 0 ? <p className="py-12 text-center text-sm text-muted-foreground">No messages yet.</p> : null}
        <div className="flex flex-col gap-6">
          {groupByDay(thread.messages, thread.timezone).map((group) => (
            <div key={group.day} className="flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <Separator className="flex-1" />
                <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{dayHeading(group.day, thread.timezone, new Date())}</span>
                <Separator className="flex-1" />
              </div>
              {group.messages.map((message) => {
                const own = message.senderId === accountId
                return (
                  <div key={message.id} data-testid="message" className={cn("flex max-w-[92%] flex-col gap-1 sm:max-w-[85%]", own ? "ml-auto items-end" : "mr-auto items-start")}>
                    {!own ? <span className="text-xs font-medium">{message.senderName}</span> : null}
                    <div className={cn("rounded-2xl px-3.5 py-2.5 text-sm break-words whitespace-pre-wrap [overflow-wrap:anywhere]", own ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm border bg-card")}>
                      {message.body}
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {own ? "You · " : ""}
                      {clockTime(message.sentAt, thread.timezone)}
                    </span>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2 border-t px-4 py-3 sm:px-5">
        {query.error ? <p role="alert" className="text-sm text-destructive">Could not refresh: {query.error.message}</p> : null}
        {send.error ? <p role="alert" className="text-sm text-destructive">{send.error.message}</p> : null}
        <Textarea value={draft} maxLength={LIMITS.body} onChange={(event) => onDraft(event.target.value)} onKeyDown={onKeyDown} rows={2} placeholder="Write a reply…" aria-label="Message body" className="min-h-[68px] resize-none" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Enter sends, Shift+Enter adds a line.</p>
          <Button onClick={() => void submit()} disabled={!draft.trim() || busy}>
            <SendIcon data-icon="inline-start" />
            {busy ? "Sending…" : "Send"}
          </Button>
        </div>
      </div>
    </>
  )
}
