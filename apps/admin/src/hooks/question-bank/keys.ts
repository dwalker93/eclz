import type { BankListParams } from "./types"

/** Every query key of the question bank screen, from one root. */
export const bankKeys = {
  all: ["question-bank"] as const,
  lists: () => [...bankKeys.all, "list"] as const,
  list: (params: BankListParams) => [...bankKeys.lists(), params] as const,
  detail: (id: string) => [...bankKeys.all, "detail", id] as const,
}
