"use client"

import { useState } from "react"
import type { ReactNode } from "react"

import { Label } from "@workspace/ui/components/label"

import { LoadState } from "@/components/billing/billing-screen"
import { useLoad } from "@/lib/use-load"

type Child = { id: string; studentNo: string; fullName: string }

/** The signed-in guardian's own children. The pages under it show the chosen child only, and start over when another is chosen. */
export function ChildPicker({ children }: { children: (childId: string) => ReactNode }) {
  const { data, error, reload } = useLoad<{ children: Child[] }>("/parent/children")
  const [picked, setPicked] = useState("")

  if (!data) return <LoadState error={error} onRetry={reload} />
  const chosen = data.children.find((c) => c.id === picked) ?? data.children[0]
  if (!chosen) return <p className="rounded-lg border p-4 text-sm text-muted-foreground">No children are linked to your account. Please contact the office.</p>

  return (
    <div className="flex flex-col gap-4">
      {data.children.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="billing-child">Child</Label>
          <select
            id="billing-child"
            value={chosen.id}
            onChange={(e) => setPicked(e.target.value)}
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
