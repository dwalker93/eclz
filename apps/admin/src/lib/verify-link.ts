/**
 * The portal's page that checks a receipt, for printing on it. The portal is a separate app, so its address comes from
 * NEXT_PUBLIC_PORTAL_URL; without one (or with something that is not a web address) the receipt prints its code only.
 */
export function verifyLink(portalUrl: string | undefined, code: string): string | null {
  if (!portalUrl) return null
  try {
    const url = new URL(portalUrl)
    return url.protocol === "https:" || url.protocol === "http:" ? `${url.origin}/verify/${encodeURIComponent(code)}` : null
  } catch {
    return null
  }
}
