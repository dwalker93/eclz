import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"

import { SESSION_COOKIE } from "@/lib/session-cookie"

/**
 * Sends a visitor with no session cookie to the sign-in page. Only a convenience: the cookie's presence proves nothing, and every API route checks the
 * session itself. A stale or forged cookie gets the page shell, then 401 from the API, which sends the browser back to /sign-in.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.has(SESSION_COOKIE)) return NextResponse.next()
  const signIn = new URL("/sign-in", request.url)
  signIn.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search)
  return NextResponse.redirect(signIn)
}

// Only the signed-in area; the home page, the sign-in page and the API stay open.
export const config = {
  matcher: ["/portal/:path*"],
}
