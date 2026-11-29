import { NextResponse, type NextRequest } from "next/server"

import {
  isPortalRole,
  PORTAL_ROLE_COOKIE,
  resolvePortalRole,
} from "@/lib/portal-role"

/**
 * Role-less portal routing for the UI preview.
 *
 * The real app keeps three internal route trees
 * (`/portal/{student,lecturer,parent}/...`). Visitors use the simplified
 * `/portal/...` URLs; this proxy reads the demo role cookie and rewrites to the
 * matching tree, then redirects any explicit role-prefixed URL back to the
 * role-less form so the role segment never appears in normal use.
 */
export function proxy(request: NextRequest) {
  const segments = request.nextUrl.pathname.split("/").filter(Boolean)

  if (segments[0] !== "portal") {
    return NextResponse.next()
  }

  // /portal/parent/timetable -> /portal/timetable
  if (segments.length >= 2 && isPortalRole(segments[1])) {
    const rest = segments.slice(2).join("/")
    const url = request.nextUrl.clone()
    url.pathname = rest ? `/portal/${rest}` : "/portal"
    url.search = request.nextUrl.search

    return NextResponse.redirect(url)
  }

  // The shared account area is not part of any role tree.
  if (segments[1] === "account") {
    return NextResponse.next()
  }

  const role = resolvePortalRole(request.cookies.get(PORTAL_ROLE_COOKIE)?.value)
  const rest = segments.slice(1).join("/")
  const url = request.nextUrl.clone()
  url.pathname = rest ? `/portal/${role}/${rest}` : `/portal/${role}`

  return NextResponse.rewrite(url)
}

export const config = {
  matcher: ["/portal", "/portal/:path*"],
}
