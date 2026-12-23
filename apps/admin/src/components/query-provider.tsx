"use client"

import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

import { TanStackDevtools } from "@tanstack/react-devtools"
import { ReactQueryDevtoolsPanel } from "@tanstack/react-query-devtools"
import { tableDevtoolsPlugin } from "@tanstack/react-table-devtools"

import { ApiError } from "@/lib/api-client"

/**
 * One cache for the admin. Created in state, not at module level, so each browser session has its own and server rendering never shares one between visitors.
 * Defaults: a result is fresh for 30 s (going back to a page shows it at once, then refreshes quietly); a failed read is retried once, but never a refusal
 * (401, 403, 404 or a validation error would only fail again); the window regaining focus does not refetch, which would be noisy for a back-office tool.
 */
export function QueryProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: (failures, error) =>
              failures < 1 &&
              !(
                error instanceof ApiError &&
                error.status >= 400 &&
                error.status < 500
              ),
          },
        },
      })
  )
  return (
    <QueryClientProvider client={client}>
      {children}
      {/* A developer tool: it must not reach the people using the app, where its button also covers controls in the bottom corner. */}
      {process.env.NODE_ENV === "development" ? (
        <TanStackDevtools
          plugins={[
            tableDevtoolsPlugin(),
            {
              name: "TanStack Query",
              render: <ReactQueryDevtoolsPanel />,
            },
          ]}
        />
      ) : null}
    </QueryClientProvider>
  )
}
