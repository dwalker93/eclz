import { identity } from "@/lib/account-guard"

/** Calls the API served by this app (`/api/v1`), with the session cookie. Errors come back as `ApiError` with the API's code and message. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message)
    this.name = "ApiError"
  }
}

/** The account this tab showed the draft to goes with every write to the admin API, so the server refuses it if the session has since passed to someone else. */
export function requestHeaders(path: string, init: { method?: string; body?: unknown }, account: string | null = identity.known): Record<string, string> | undefined {
  const headers: Record<string, string> = {}
  if (init.body !== undefined) headers["content-type"] = "application/json"
  const write = (init.method ?? "GET") !== "GET" && (init.method ?? "GET") !== "HEAD"
  if (write && account && path.startsWith("/admin/")) headers["x-account-id"] = account
  return Object.keys(headers).length > 0 ? headers : undefined
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/v1${path}`, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      headers: requestHeaders(path, init),
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e
    throw new ApiError(0, "network", "Could not reach the server. Check your connection and try again.")
  }
  // A body that is not JSON is read as nothing; but an aborted request stays an abort, so the caller (a search that was replaced, a closed page) can tell.
  const data = (await res.json().catch((e: unknown) => {
    if (e instanceof DOMException && e.name === "AbortError") throw e
    return null
  })) as { error?: { code?: string; message?: string } } | null
  if (!res.ok) {
    // A session that has ended or never existed: back to the sign-in page (the sign-in calls themselves report their own 401).
    if (res.status === 401 && !path.startsWith("/auth/") && typeof window !== "undefined") {
      window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`)
    }
    throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? "Something went wrong. Try again.")
  }
  return data as T
}
