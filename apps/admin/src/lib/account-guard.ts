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

/** `known` is the account this tab first saw (null before the first answer). */
export function judgeAccount(known: string | null, answer: AccountAnswer): AccountVerdict {
  if (answer.kind === "unknown") return "keep"
  if (answer.kind === "signed-out") return known === null ? "keep" : "restart"
  if (known === null) return "remember"
  return answer.userId === known ? "keep" : "restart"
}
