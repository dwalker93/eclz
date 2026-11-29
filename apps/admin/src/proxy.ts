import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"

import { SESSION_COOKIE } from "@/lib/session-cookie"

/**
 * Sends a visitor with no session cookie to the sign-in page. This is only a convenience: the cookie's presence proves nothing, and every API route checks the
 * session itself. A stale or forged cookie gets the page shell, and then 401 from every API call, which sends the browser back to /login.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.has(SESSION_COOKIE)) return NextResponse.next()
  const login = new URL("/login", request.url)
  const next = request.nextUrl.pathname + request.nextUrl.search
  if (next !== "/") login.searchParams.set("next", next)
  return NextResponse.redirect(login)
}

// Not for the API, Next's own files, or the sign-in page.
export const config = {
  matcher: ["/((?!api/|_next/|login$|favicon.ico).*)"],
}
