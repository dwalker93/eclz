"use client"

import { useEffect, useState } from "react"

import { Avatar, AvatarFallback } from "@workspace/ui/components/avatar"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { cn } from "@workspace/ui/lib/utils"
import { BookOpenIcon, InboxIcon, PlusIcon, SearchIcon } from "lucide-react"

import { StartThreadDialog } from "@/components/messages/start-thread-dialog"
import { ThreadView } from "@/components/messages/thread-view"
import { initials, listTime, officeSummary, peopleSummary, MAX_LIMIT, moreLimit, THREAD_STEP } from "@/hooks/messages/message-view"
import { useAccountId, useThreads } from "@/hooks/messages/use-messages"

export function MessageCenter() {
  const accountId = useAccountId()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [limit, setLimit] = useState(THREAD_STEP)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [startOpen, setStartOpen] = useState(false)
  const query = useThreads({ search, unreadOnly, limit })
  const list = query.data

  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), 300)
    return () => clearTimeout(timer)
  }, [input])

  const setDraft = (id: string, value: string) => setDrafts((previous) => ({ ...previous, [id]: value }))

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Messages</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">Conversations between staff, and families’ messages to the branch offices you answer. Only the people in a staff conversation can read it.</p>
          </div>
          <Button onClick={() => setStartOpen(true)}>
            <PlusIcon data-icon="inline-start" />
            New conversation
          </Button>
        </div>

        <Card className="gap-0 overflow-hidden py-0 lg:h-[calc(100dvh-12.5rem)] lg:min-h-[560px]">
          <div className="grid h-full min-h-0 grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)]">
            <div className={cn("flex min-h-0 flex-col border-b lg:border-r lg:border-b-0", selectedId && "hidden lg:flex")}>
              <div className="flex flex-col gap-2.5 border-b px-4 py-3">
                <div className="relative">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input type="search" value={input} maxLength={100} onChange={(event) => setInput(event.target.value)} placeholder="Search conversations" aria-label="Search conversations" className="pl-8" />
                </div>
                <div className="flex items-center gap-1">
                  <Button variant={unreadOnly ? "ghost" : "secondary"} size="sm" onClick={() => setUnreadOnly(false)} aria-pressed={!unreadOnly}>
                    All
                    <Badge variant="outline" className="ml-1 rounded-full px-1.5 text-[10px] text-muted-foreground">{list?.total ?? "–"}</Badge>
                  </Button>
                  <Button variant={unreadOnly ? "secondary" : "ghost"} size="sm" onClick={() => setUnreadOnly(true)} aria-pressed={unreadOnly}>
                    Unread
                    <Badge variant="outline" className="ml-1 rounded-full px-1.5 text-[10px] text-muted-foreground">{list?.unreadThreads ?? "–"}</Badge>
                  </Button>
                </div>
              </div>

              <div className="max-h-[60dvh] min-h-0 flex-1 overflow-y-auto lg:max-h-none">
                {query.error ? <p role="alert" className="px-4 py-3 text-sm text-destructive">{query.error.message}</p> : null}
                {query.isPending ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">Loading conversations…</p> : null}
                {list && list.threads.length === 0 ? (
                  <p className="px-6 py-12 text-center text-sm text-muted-foreground">{list.total === 0 ? "No conversations yet." : "No conversations match."}</p>
                ) : null}
                {list?.threads.map((thread) => {
                  const selected = thread.id === selectedId
                  const last = thread.lastMessage
                  const sender = last ? (last.senderId === accountId ? "You" : (thread.others.find((p) => p.id === last.senderId)?.name ?? (thread.office ? `${thread.office.branch} office` : "Someone"))) : null
                  return (
                    <button
                      key={thread.id}
                      type="button"
                      onClick={() => setSelectedId(thread.id)}
                      aria-current={selected ? "true" : undefined}
                      className={cn("flex w-full items-start gap-3 border-b px-4 py-3 text-left hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset", selected && "bg-muted/60")}
                    >
                      <Avatar className="size-9">
                        <AvatarFallback className="text-xs">{initials(thread.others[0]?.name ?? "")}</AvatarFallback>
                      </Avatar>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-start justify-between gap-2">
                          <span className={cn("truncate text-sm", thread.unread > 0 ? "font-semibold" : "font-medium")}>
                            {thread.subject}
                            {thread.unread > 0 ? <span className="sr-only"> — {thread.unread} unread</span> : null}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">{listTime(thread.lastActivityAt, list.timezone, new Date())}</span>
                        </span>
                        <span className="truncate text-xs text-muted-foreground">{thread.office ? officeSummary(thread.office) : peopleSummary(thread.others)}</span>
                        {thread.office ? (
                          <Badge variant="secondary" className="w-fit max-w-full rounded-full px-1.5 py-0 text-[10px] font-normal">
                            <span className="truncate">{thread.office.branch} office</span>
                          </Badge>
                        ) : null}
                        <span className="truncate text-xs text-muted-foreground">{last ? `${sender}: ${last.body}` : "No messages yet"}</span>
                        {thread.course ? (
                          <Badge variant="outline" className="w-fit max-w-full gap-1 rounded-full px-1.5 py-0 text-[10px] font-normal text-muted-foreground">
                            <BookOpenIcon className="size-2.5" aria-hidden="true" />
                            <span className="truncate">{thread.course.name}</span>
                          </Badge>
                        ) : null}
                      </span>
                      {thread.unread > 0 ? <Badge className="mt-0.5 min-w-5 shrink-0 justify-center rounded-full px-1.5 text-[10px]" aria-hidden="true">{thread.unread}</Badge> : null}
                    </button>
                  )
                })}
                {list && list.matching > list.threads.length ? (
                  <div className="flex justify-center p-3">
                    {limit < MAX_LIMIT ? (
                      <Button variant="outline" size="sm" onClick={() => setLimit((n) => moreLimit(n, THREAD_STEP))} disabled={query.isPlaceholderData}>
                        Load more
                      </Button>
                    ) : (
                      <p className="text-center text-xs text-muted-foreground">Only the latest {MAX_LIMIT.toLocaleString("en-GB")} conversations can be shown. Search to find an older one.</p>
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            <div className={cn("flex min-h-0 flex-col", !selectedId && "hidden lg:flex")}>
              {selectedId ? (
                <ThreadView
                  key={selectedId}
                  id={selectedId}
                  accountId={accountId}
                  draft={drafts[selectedId] ?? ""}
                  onDraft={(value) => setDraft(selectedId, value)}
                  // Clears only what was sent: anything typed while it was on its way stays.
                  onSent={(id, sent) => setDrafts((previous) => (previous[id] === sent ? { ...previous, [id]: "" } : previous))}
                  onBack={() => setSelectedId(null)}
                />
              ) : (
                <div className="flex min-h-[420px] flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                  <InboxIcon className="size-6 text-muted-foreground" aria-hidden="true" />
                  <p className="text-sm text-muted-foreground">Choose a conversation to read it and reply.</p>
                </div>
              )}
            </div>
          </div>
        </Card>
      </div>

      <StartThreadDialog
        open={startOpen}
        onOpenChange={setStartOpen}
        onCreated={(id) => {
          setInput("")
          setSearch("")
          setUnreadOnly(false)
          setSelectedId(id)
        }}
      />
    </main>
  )
}
