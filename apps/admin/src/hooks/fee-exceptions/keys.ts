import type { FeeExceptionListParams } from "./types"

/** Every query key of the fee exceptions feature, from one root: invalidating `all` reaches every page and the cards. */
export const feeExceptionKeys = {
  all: ["fee-exceptions"] as const,
  lists: () => [...feeExceptionKeys.all, "list"] as const,
  list: (params: FeeExceptionListParams) =>
    [...feeExceptionKeys.lists(), params] as const,
  summary: () => [...feeExceptionKeys.all, "summary"] as const,
}
