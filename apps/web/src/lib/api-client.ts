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

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/v1${path}`, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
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
      window.location.assign(`/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)
    }
    throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? "Something went wrong. Try again.")
  }
  return data as T
}
