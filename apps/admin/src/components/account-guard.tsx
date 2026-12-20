"use client"

import { useEffect } from "react"

import { ApiError, api } from "@/lib/api-client"
import { createSerialRunner, identity, settleAccount, type AccountAnswer } from "@/lib/account-guard"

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
 * is a different account or no account. A check asked for while another is pending runs once more when that one ends. It does not rely on the cache's
 * freshness times. Draws nothing.
 */
export function AccountGuard() {
  useEffect(() => {
    let inFlight: AbortController | null = null
    const runner = createSerialRunner(async () => {
      const controller = new AbortController()
      inFlight = controller
      try {
        const answer = await askServer(controller.signal)
        if (controller.signal.aborted) return
        if (settleAccount(identity, answer) === "restart") window.location.reload()
      } finally {
        inFlight = null
      }
    })
    const check = () => void runner.trigger()
    const onVisible = () => {
      if (document.visibilityState === "visible") check()
    }
    check()
    window.addEventListener("focus", check)
    window.addEventListener("pageshow", check)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      runner.dispose()
      window.removeEventListener("focus", check)
      window.removeEventListener("pageshow", check)
      document.removeEventListener("visibilitychange", onVisible)
      inFlight?.abort()
    }
  }, [])
  return null
}
