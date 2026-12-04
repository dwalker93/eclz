import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { lecturerNav } from "./lecturer-navigation"
import { parentNav } from "./parent-navigation"
import { studentNav, type PortalNavGroup } from "./student-navigation"

const app = join(import.meta.dir, "..", "app")
const components = join(import.meta.dir, "..", "components")

/** A URL path (no query or fragment) is a page if the app has a `page.tsx` for it. */
const isPage = (url: string) => existsSync(join(app, ...url.split("/").filter(Boolean), "page.tsx"))
const urlsOf = (nav: PortalNavGroup[]) => nav.flatMap((g) => g.items).flatMap((i) => (i.url ? [i.url] : []))

describe("portal links resolve to real pages (the proxy no longer rewrites role-less URLs)", () => {
  for (const [role, nav] of [["student", studentNav], ["lecturer", lecturerNav], ["parent", parentNav]] as const) {
    test(`every ${role} navigation item is a page under /portal/${role}`, () => {
      const urls = urlsOf(nav)
      expect(urls.length).toBeGreaterThan(5)
      for (const url of urls) {
        expect(url === `/portal/${role}` || url.startsWith(`/portal/${role}/`)).toBe(true)
        expect(isPage(url)).toBe(true)
      }
    })
  }

  test("every literal /portal/... link in a component is a page", () => {
    const bad: string[] = []
    for (const file of readdirSync(components).filter((f) => f.endsWith(".tsx"))) {
      const text = readFileSync(join(components, file), "utf8")
      for (const m of text.matchAll(/(?:href=|url:\s*)"(\/portal[^"?#]*)[^"]*"/g)) if (!isPage(m[1]!)) bad.push(`${file}: ${m[1]}`)
    }
    expect(bad).toEqual([])
  })
})
