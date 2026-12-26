"use client"

import { useState } from "react"

import { Button } from "@workspace/ui/components/button"

import { api } from "@/lib/api-client"

/** Opens a stored file in a new tab. The link is asked for on each press, because it works for a few minutes only. */
export function OpenFileButton({ path, label }: { path: string; label: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function open() {
    setError(null)
    setBusy(true)
    // The tab is opened during the press, or the browser would block it as a pop-up once the link has arrived.
    const tab = window.open("", "_blank")
    if (tab) tab.opener = null
    try {
      const { url } = await api<{ url: string }>(path)
      if (tab) tab.location.href = url
      else window.location.assign(url)
    } catch (e) {
      tab?.close()
      setError(e instanceof Error ? e.message : "Could not open the file.")
    }
    setBusy(false)
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" variant="outline" size="sm" onClick={() => void open()} disabled={busy}>
        {busy ? "Opening…" : label}
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
