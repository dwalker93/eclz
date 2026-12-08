import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { timetableKeys } from "./keys"
import type { SlotEdit, SlotInput, SlotRow } from "./types"

/** `POST /admin/schedule-slots`: adds a weekly slot. A room or teacher clash comes back as a 409 with a message naming the other class. */
export function useCreateSlot() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: SlotInput) =>
      api<{ slot: SlotRow }>("/admin/schedule-slots", {
        method: "POST",
        body: input,
      }).then((r) => r.slot),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: timetableKeys.all }),
  })
}

/** `PATCH /admin/schedule-slots/:id`: sends only the changed fields. */
export function useUpdateSlot() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ slotId, ...edit }: SlotEdit & { slotId: string }) =>
      api<{ slot: SlotRow }>(`/admin/schedule-slots/${slotId}`, {
        method: "PATCH",
        body: edit,
      }).then((r) => r.slot),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: timetableKeys.all }),
  })
}

/** `DELETE /admin/schedule-slots/:id`: removes the weekly slot; dated sessions already made stay. */
export function useDeleteSlot() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (slotId: string) =>
      api<{ id: string }>(`/admin/schedule-slots/${slotId}`, {
        method: "DELETE",
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: timetableKeys.all }),
  })
}
