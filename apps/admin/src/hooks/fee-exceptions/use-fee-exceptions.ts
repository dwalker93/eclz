import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { feeExceptionKeys } from "./keys"
import { feeExceptionListQuery } from "./fee-exception-view"
import type {
  FeeExceptionList,
  FeeExceptionListParams,
  FeeExceptionSummary,
} from "./types"

/** One page of `GET /admin/fee-exceptions` for a standing, search and filters; the previous page stays on screen while the next loads. */
export function useFeeExceptions(params: FeeExceptionListParams) {
  return useQuery({
    queryKey: feeExceptionKeys.list(params),
    queryFn: ({ signal }) =>
      api<FeeExceptionList>(
        `/admin/fee-exceptions?${feeExceptionListQuery(params)}`,
        { signal }
      ),
    placeholderData: keepPreviousData,
  })
}

/** `GET /admin/fee-exceptions/summary`: the cards and the tab counts. */
export function useFeeExceptionSummary() {
  return useQuery({
    queryKey: feeExceptionKeys.summary(),
    queryFn: ({ signal }) =>
      api<FeeExceptionSummary>("/admin/fee-exceptions/summary", { signal }),
  })
}
