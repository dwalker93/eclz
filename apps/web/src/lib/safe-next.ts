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

/**
 * The requested path if, once the browser has resolved it (`/portal/../admin` is `/admin`, `%2e%2e` is `..`), it is still inside the portal or is
 * the printable receipt page (which checks its own parameters); else null.
 * The resolved form is returned, with its query string and fragment kept.
 */
function portalPath(next: string | null): string | null {
  const wanted = safeNext(next)
  if (wanted === "/") return null
  const u = new URL(wanted, "http://site.invalid")
  return u.pathname.startsWith("/portal/") || u.pathname === "/receipt" ? `${u.pathname}${u.search}${u.hash}` : null
}

/**
 * Where to go after signing in: the page the visitor came from if it is inside the portal (or a receipt) and the account has a portal here, else the home of the first
 * portal the account has, else null (staff only, or the portal is switched off).
 */
export function afterSignIn(next: string | null, portals: Record<string, boolean>): string | null {
  const home = (["parent", "student", "lecturer"] as const).find((p) => portals[p])
  if (!home) return null
  return portalPath(next) ?? `/portal/${home}`
}
