"use client"

import { useState } from "react"
import type { ReactNode } from "react"

import { Label } from "@workspace/ui/components/label"

import { LoadState } from "@/components/billing/billing-screen"
import { useLoad } from "@/lib/use-load"

type Child = { id: string; studentNo: string; fullName: string }

const KEY = "eclz.parent.child"
/** Which child the parent was looking at, so every page opens on the same one. Only a preference: the server decides who may be seen. */
export function rememberChild(id: string) {
  try {
    window.sessionStorage.setItem(KEY, id)
  } catch {
    // Storage can be switched off; the first child is shown instead.
  }
}
function remembered() {
  try {
    return window.sessionStorage.getItem(KEY) ?? ""
  } catch {
    return ""
  }
}

/** The child a link names (`?child=`), so that opening it in a new tab, which has no stored choice, shows the right one. */
const named = () => new URLSearchParams(window.location.search).get("child") ?? ""

/** The signed-in guardian's own children. The pages under it show the chosen child only, and start over when another is chosen. */
export function ChildPicker({ children }: { children: (childId: string) => ReactNode }) {
  const { data, error, reload } = useLoad<{ children: Child[] }>("/parent/children")
  const [picked, setPicked] = useState("")

  // The list arrives after the first render, so reading the address and storage here cannot make the server and browser output differ. A child picked
  // here comes first, then the one the address names, then the one looked at last; any id that is not one of the guardian's children is ignored.
  if (!data) return <LoadState error={error} onRetry={reload} />
  const linked = data.children.find((c) => c.id === named())
  const chosen = data.children.find((c) => c.id === picked) ?? linked ?? data.children.find((c) => c.id === remembered()) ?? data.children[0]
  // Keep the linked child for the pages opened next from the menu.
  if (chosen && linked === chosen) rememberChild(chosen.id)
  if (!chosen) return <p className="rounded-lg border p-4 text-sm text-muted-foreground">No children are linked to your account. Please contact the office.</p>

  return (
    <div className="flex flex-col gap-4">
      {data.children.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="portal-child">Child</Label>
          <select
            id="portal-child"
            value={chosen.id}
            onChange={(e) => {
              setPicked(e.target.value)
              rememberChild(e.target.value)
              // The address must not bring the linked child back on a reload.
              const url = new URL(window.location.href)
              url.searchParams.delete("child")
              window.history.replaceState(window.history.state, "", url)
            }}
            className="h-9 max-w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {data.children.map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName} ({c.studentNo})
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div key={chosen.id}>{children(chosen.id)}</div>
    </div>
  )
}
