import type { ReactNode } from "react"

/** A read-only list of what the office holds. */
export function Details({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-y rounded-lg border">
      {rows.map(([label, value]) => (
        <div key={label} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:gap-4">
          <dt className="w-32 shrink-0 text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  )
}

export function OfficeNote() {
  return <p className="text-sm text-muted-foreground">To change anything here, contact the office.</p>
}
