"use client"

import { useCallback, useEffect, useState } from "react"

import { api } from "@/lib/api-client"

/** Reads one thing from the API. Nothing read for another path is ever shown: a change of path starts empty. */
export function useLoad<T>(path: string | null) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: string }>({ path: null })
  const [turn, setTurn] = useState(0)

  useEffect(() => {
    if (!path) return
    const abort = new AbortController()
    api<T>(path, { signal: abort.signal }).then(
      (data) => setState({ path, data }),
      (e: unknown) => {
        if (!abort.signal.aborted) setState({ path, error: e instanceof Error ? e.message : "Could not load this." })
      }
    )
    return () => abort.abort()
  }, [path, turn])

  const reload = useCallback(() => setTurn((t) => t + 1), [])
  const current = state.path === path
  return { data: current ? state.data : undefined, error: current ? state.error : undefined, reload }
}
