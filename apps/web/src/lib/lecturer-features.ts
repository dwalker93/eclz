import type { PortalNavGroup } from "@/lib/student-navigation"

/** The switches in the organization settings that decide whether a lecturer page exists. */
export type LecturerFeatures = { onlineExams: boolean; commissions: boolean }

const NEEDS: Record<string, keyof LecturerFeatures> = {
  "/portal/lecturer/exams": "onlineExams",
  "/portal/lecturer/questions": "onlineExams",
  "/portal/lecturer/results": "onlineExams",
  "/portal/lecturer/earnings": "commissions",
}

/** True only when the server has said the page's feature is off. */
export function switchedOff(path: string, features: LecturerFeatures | undefined): boolean {
  const need = NEEDS[path]
  return need !== undefined && features?.[need] === false
}

/**
 * The menu without the switched-off pages. Until the answer arrives the pages
 * that depend on a switch are left out, so none appears and then vanishes. If it
 * cannot be read they are all shown: each page's own requests are still checked.
 */
export function menuFor(nav: PortalNavGroup[], features: LecturerFeatures | undefined, failed: boolean): PortalNavGroup[] {
  const shown = (url: string | undefined) => {
    const need = url ? NEEDS[url] : undefined
    return need === undefined || (features ? features[need] : failed)
  }
  return nav
    .map((group) => ({ ...group, items: group.items.filter((item) => shown(item.url)) }))
    .filter((group) => group.items.length > 0)
}
