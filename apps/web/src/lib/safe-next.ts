/**
 * Only a path on this site: anything else (another address, `//host`, `/\host`) goes to the dashboard. Control characters are refused too: browsers
 * drop tabs and line breaks inside a URL, so `/<tab>/evil.example` would be read as `//evil.example`. The parsed destination must also stay on this origin.
 */
export function safeNext(next: string | null): string {
  if (!next || !/^\/(?![/\\])/.test(next) || /[\u0000-\u001f\u007f]/.test(next)) return "/"
  try {
    return new URL(next, "http://site.invalid").origin === "http://site.invalid" ? next : "/"
  } catch {
    return "/"
  }
}

/** Where to go after signing in: the page the visitor came from if it is inside the portal, else the home of the first portal the account has, else null. */
export function afterSignIn(next: string | null, portals: Record<string, boolean>): string | null {
  const wanted = safeNext(next)
  if (wanted.startsWith("/portal/")) return wanted
  for (const p of ["parent", "student", "lecturer"] as const) if (portals[p]) return `/portal/${p}`
  return null
}
