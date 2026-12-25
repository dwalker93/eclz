import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { contentListQuery } from "./content-view"
import type {
  ContentDetail,
  ContentFilters,
  ContentList,
  ContentOptions,
  CreateContentBody,
  UpdateContentBody,
} from "./types"

export const contentKeys = {
  all: ["content"] as const,
  list: (f: ContentFilters) => ["content", "list", f] as const,
  detail: (id: string) => ["content", "detail", id] as const,
  options: ["content", "options"] as const,
}

export function useContentList(filters: ContentFilters) {
  return useQuery({
    queryKey: contentKeys.list(filters),
    queryFn: ({ signal }) => api<ContentList>(`/admin/content/items?${contentListQuery(filters)}`, { signal }),
    placeholderData: keepPreviousData,
  })
}

export function useContentDetail(id: string | null) {
  return useQuery({
    queryKey: contentKeys.detail(id ?? ""),
    queryFn: ({ signal }) => api<ContentDetail>(`/admin/content/items/${id}`, { signal }),
    enabled: id !== null,
  })
}

export function useContentOptions() {
  return useQuery({
    queryKey: contentKeys.options,
    queryFn: ({ signal }) => api<ContentOptions>("/admin/content/options", { signal }),
  })
}

/** Every write reads the list, the open item and the choices again, whether it worked or not. */
function useContentWrite<I, O>(run: (input: I) => Promise<O>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSettled: () => queryClient.invalidateQueries({ queryKey: contentKeys.all }),
  })
}

export const useCreateContent = () =>
  useContentWrite((body: CreateContentBody) =>
    api<{ item: { id: string; title: string } }>("/admin/content/items", { method: "POST", body }),
  )

export const useUpdateContent = () =>
  useContentWrite(({ id, body }: { id: string; body: UpdateContentBody }) =>
    api<unknown>(`/admin/content/items/${id}`, { method: "PATCH", body }),
  )

export const useContentStatus = () =>
  useContentWrite(({ id, status }: { id: string; status: "published" | "archived" }) =>
    api<unknown>(`/admin/content/items/${id}/status`, { method: "POST", body: { status } }),
  )

export const useAddContentBranch = () =>
  useContentWrite(({ id, branchId }: { id: string; branchId: string }) =>
    api<unknown>(`/admin/content/items/${id}/branches`, { method: "POST", body: { branchIds: [branchId] } }),
  )

export const useAddSection = () =>
  useContentWrite(({ courseId, title }: { courseId: string; title: string }) =>
    api<{ section: { id: string } }>(`/admin/content/courses/${courseId}/sections`, {
      method: "POST",
      body: { title },
    }),
  )

export const useAttachContent = () =>
  useContentWrite(({ courseId, ...body }: { courseId: string; contentId: string; sectionId: string | null }) =>
    api<unknown>(`/admin/content/courses/${courseId}/content`, { method: "POST", body }),
  )

export const useDetachContent = () =>
  useContentWrite(({ courseId, contentId }: { courseId: string; contentId: string }) =>
    api<unknown>(`/admin/content/courses/${courseId}/content/${contentId}`, { method: "DELETE" }),
  )
