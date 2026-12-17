"use client"

import { useEffect } from "react"

import { ApiError, api } from "@/lib/api-client"
import { judgeAccount, type AccountAnswer } from "@/lib/account-guard"

/** The account this tab first saw. Module-level, so it survives the guard unmounting (the sign-in page has no shell) and goes with a full page load. */
let knownUserId: string | null = null

async function askServer(signal: AbortSignal): Promise<AccountAnswer> {
  try {
    const me = await api<{ userId: string }>("/auth/me", { signal })
    return { kind: "user", userId: me.userId }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return { kind: "signed-out" }
    return { kind: "unknown" }
  }
}

/**
 * Keeps one tab from showing one account's cached data after another tab signed in as someone else. It asks the server who the session belongs to when the tab
 * opens and whenever it comes back into view or focus, and reloads the tab (a fresh cache, then the server decides what this session may see) when the answer
 * is a different account or no account. It does not rely on the cache's freshness times. Draws nothing.
 */
export function AccountGuard() {
  useEffect(() => {
    let inFlight: AbortController | null = null
    async function check() {
      if (inFlight) return
      const controller = new AbortController()
      inFlight = controller
      try {
        const answer = await askServer(controller.signal)
        if (controller.signal.aborted) return
        const verdict = judgeAccount(knownUserId, answer)
        if (verdict === "restart") window.location.reload()
        else if (verdict === "remember" && answer.kind === "user") knownUserId = answer.userId
      } finally {
        inFlight = null
      }
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") void check()
    }
    void check()
    window.addEventListener("focus", check)
    window.addEventListener("pageshow", check)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.removeEventListener("focus", check)
      window.removeEventListener("pageshow", check)
      document.removeEventListener("visibilitychange", onVisible)
      inFlight?.abort()
    }
  }, [])
  return null
}
