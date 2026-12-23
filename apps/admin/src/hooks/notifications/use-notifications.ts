import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { listQuery } from "./notification-view"
import type { ChannelState, DeliveryPage, DeliveryParams, ExternalChannel, Template } from "./types"

const root = ["notifications"] as const

export function useDeliveries(params: DeliveryParams) {
  return useQuery({
    queryKey: [...root, "log", params] as const,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<DeliveryPage>(`/admin/notifications?${listQuery(params)}`, { signal }),
  })
}

export function useChannels() {
  return useQuery({
    queryKey: [...root, "channels"] as const,
    queryFn: ({ signal }) => api<{ channels: ChannelState[] }>("/admin/notification-channels", { signal }),
  })
}

export function useTemplates() {
  return useQuery({
    queryKey: [...root, "templates"] as const,
    queryFn: ({ signal }) => api<{ templates: Template[] }>("/admin/notification-templates", { signal }),
  })
}

/** A write refreshes what it changed whether it succeeds or not: a refusal often means the screen is out of date. */
type Part = "log" | "channels" | "templates"
function useWrite<T>(parts: Part[], send: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: send, onSettled: () => Promise.all(parts.map((part) => queryClient.invalidateQueries({ queryKey: [...root, part] }))) })
}

export const useRetry = () => useWrite(["log"], (id: string) => api(`/admin/notifications/${id}/retry`, { method: "POST" }))

export const useResolve = () =>
  useWrite(["log"], ({ id, outcome, attempt }: { id: string; outcome: "sent" | "not_delivered"; attempt: number }) =>
    api(`/admin/notifications/${id}/resolve`, { method: "POST", body: { outcome, attempt } }))

export const useSetChannel = () =>
  useWrite(["channels"], ({ channel, enabled }: { channel: ExternalChannel; enabled: boolean }) => api(`/admin/notification-channels/${channel}`, { method: "PUT", body: { enabled } }))

export const useSaveTemplate = () =>
  // The log words each message from its template, so it changes too.
  useWrite(["templates", "log"], ({ event, channel, body }: { event: string; channel: ExternalChannel; body: { subject?: string; body: string } }) =>
    api(`/admin/notification-templates/${event}/${channel}`, { method: "PUT", body })
  )
