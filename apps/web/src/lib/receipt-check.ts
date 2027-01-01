export type PublicReceipt =
  | { status: "genuine"; organizationName: string; branchName: string; receiptNo: string; amount: string; date: string; student: string }
  | { status: "cancelled" | "not_found" | "unconfirmed" }

export const verifyPath = (code: string) => `/verify/${encodeURIComponent(code)}`

/** The code from what was typed or pasted: the code itself, or the whole link to this page. Null when there is nothing usable. */
export function codeFrom(typed: string): string | null {
  const text = typed.replace(/\s+/g, "")
  const found = /\/verify\/([^/?#]+)/.exec(text)?.[1] ?? text
  return /^[A-Za-z0-9_-]+$/.test(found) ? found : null
}
