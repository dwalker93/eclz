/**
 * What the signed-in account looks like to a tab that has been open for a while. The admin keeps one query cache for the whole tab, and the cache holds
 * account-specific data (students, payments, settings). If another tab signs out and in as someone else, this tab's session cookie is the new account's, but its
 * cache is still the old one's, so it must start over rather than show it.
 */
export type AccountAnswer =
  | { kind: "user"; userId: string }
  /** The server says there is no session any more. */
  | { kind: "signed-out" }
  /** The check itself failed (offline, a server error): nothing is known, so nothing changes. */
  | { kind: "unknown" }

export type AccountVerdict = "remember" | "keep" | "restart"

/**
 * `known` is the account this tab first saw (null before the first answer). `sawUnknown` says an earlier check failed before any account was known: the
 * cache may already hold rows that were read under an account nobody confirmed, so a first answer after that cannot be trusted to be the cache's owner.
 */
export function judgeAccount(known: string | null, answer: AccountAnswer, sawUnknown = false): AccountVerdict {
  if (answer.kind === "unknown") return "keep"
  if (answer.kind === "signed-out") return known === null ? "keep" : "restart"
  if (known === null) return sawUnknown ? "restart" : "remember"
  return answer.userId === known ? "keep" : "restart"
}

/** What this tab knows about its account. `known` is also what the API client sends with every write, so the server can refuse a draft made under another account. */
export interface IdentityState {
  known: string | null
  sawUnknown: boolean
}

/** The account this tab first saw. Module-level, so it survives the guard unmounting (the sign-in page has no shell) and goes with a full page load. */
export const identity: IdentityState = { known: null, sawUnknown: false }

/** Applies one answer to the state and says what to do about it. */
export function settleAccount(state: IdentityState, answer: AccountAnswer): AccountVerdict {
  const verdict = judgeAccount(state.known, answer, state.sawUnknown)
  if (answer.kind === "unknown" && state.known === null) state.sawUnknown = true
  if (verdict === "remember" && answer.kind === "user") state.known = answer.userId
  return verdict
}

/**
 * Runs `run` one at a time. A trigger that arrives while a run is pending is not lost: one more run follows when the pending one ends, so a session change
 * that happened during the pending request is still seen. Any number of triggers during one run make one follow-up.
 */
export function createSerialRunner(run: () => Promise<void>) {
  let running = false
  let again = false
  let disposed = false
  async function trigger(): Promise<void> {
    if (disposed) return
    if (running) {
      again = true
      return
    }
    running = true
    try {
      await run()
    } finally {
      running = false
    }
    if (again) {
      again = false
      await trigger()
    }
  }
  return {
    trigger,
    dispose() {
      disposed = true
    },
  }
}
