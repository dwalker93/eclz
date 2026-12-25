import { keepPreviousData, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { listQuery } from "./message-view"
import type { NewThread, StaffOption, Thread, ThreadList } from "./types"

const root = ["messages"] as const

/** Whose messages are "mine". The account guard reloads the tab if the session passes to someone else. */
export function useAccountId(): string | null {
  return useQuery({ queryKey: ["auth", "me"] as const, queryFn: ({ signal }) => api<{ userId: string }>("/auth/me", { signal }) }).data?.userId ?? null
}

/** There is no push channel, so the screen asks again while it is on screen. */
export function useThreads(params: { search: string; unreadOnly: boolean; limit: number }) {
  return useQuery({
    queryKey: [...root, "list", params] as const,
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
    queryFn: ({ signal }) => api<ThreadList>(`/admin/message-threads?${listQuery(params)}`, { signal }),
  })
}

export function useThread(id: string | null, limit: number) {
  return useQuery<Thread>({
    queryKey: [...root, "thread", id, limit] as const,
    enabled: id !== null,
    // Keeps the conversation on screen while older messages load, never another conversation's.
    placeholderData: (previous: Thread | undefined) => (previous?.id === id ? previous : undefined),
    refetchInterval: 10_000,
    queryFn: ({ signal }) => api<Thread>(`/admin/message-threads/${id}?limit=${limit}`, { signal }),
  })
}

export function useStaff(search: string, enabled: boolean) {
  return useQuery<StaffOption[]>({
    queryKey: [...root, "people", search] as const,
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<{ people: StaffOption[] }>(`/admin/message-people?${new URLSearchParams(search ? { search } : {})}`, { signal }).then((r) => r.people),
  })
}

function useWrite<T, R>(send: (input: T) => Promise<R>, options?: { mutationKey?: readonly unknown[]; scope?: { id: string } }) {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: send, onSettled: () => queryClient.invalidateQueries({ queryKey: root }), ...options })
}

/** Marking read and unread run one after another, in the order asked, so a slow "read" cannot undo a later "unread". */
const readState = { scope: { id: "messages-read-state" } }

export const useCreateThread = () => useWrite((body: NewThread) => api<{ id: string }>("/admin/message-threads", { method: "POST", body }))

const sendKey = (id: string) => [...root, "send", id] as const

/**
 * Sending in one conversation. `busy` and `isBusy` count a send started before the reader switched away and came back, which the mutation's own state
 * does not know about.
 */
export function useSendMessage(id: string) {
  const queryClient = useQueryClient()
  const send = useWrite((body: string) => api(`/admin/message-threads/${id}/messages`, { method: "POST", body: { body } }), { mutationKey: sendKey(id) })
  const busy = useIsMutating({ mutationKey: sendKey(id) }) > 0
  return { send, busy, isBusy: () => queryClient.isMutating({ mutationKey: sendKey(id) }) > 0 }
}

export const useMarkRead = () => useWrite(({ id, upTo }: { id: string; upTo: string }) => api(`/admin/message-threads/${id}/read`, { method: "POST", body: { upTo } }), readState)

export const useMarkUnread = () => useWrite((id: string) => api(`/admin/message-threads/${id}/unread`, { method: "POST" }), readState)
