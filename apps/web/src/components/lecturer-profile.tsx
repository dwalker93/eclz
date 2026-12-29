"use client"

import { useState, type FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"

import { LoadState } from "@/components/billing/billing-screen"
import { LecturerPage } from "@/components/school/portal-page"
import { api, ApiError } from "@/lib/api-client"
import type { TeacherProfile } from "@/lib/teaching"
import { useLoad } from "@/lib/use-load"

export function LecturerProfile() {
  return (
    <LecturerPage title="My Profile" description="Your record as the office holds it. Ask the office to change anything here.">
      <Profile />
      <PasswordForm />
    </LecturerPage>
  )
}

function Profile() {
  const { data, error, reload } = useLoad<TeacherProfile>("/lecturer/teaching/profile")
  if (!data) return <LoadState error={error} onRetry={reload} />
  const rows: [string, string | null][] = [
    ["Name", data.fullName],
    ["Qualification", data.qualification],
    ["About", data.bio],
    ["Email", data.email],
    ["Phone", data.phone],
    ["Branches", data.branches.join(", ")],
    ["Active courses", data.courses.join(", ")],
  ]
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

function PasswordForm() {
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [again, setAgain] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (next !== again) return setMessage({ ok: false, text: "The two new passwords are not the same." })
    setBusy(true)
    setMessage(null)
    try {
      await api("/auth/change-password", { method: "POST", body: { currentPassword: current, newPassword: next } })
      setCurrent("")
      setNext("")
      setAgain("")
      setMessage({ ok: true, text: "Password changed. Your other devices have been signed out." })
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : "Could not change the password. Try again." })
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-lg border p-4">
      <h2 className="font-semibold">Change password</h2>
      {(
        [
          ["current", "Current password", current, setCurrent, "current-password"],
          ["next", "New password", next, setNext, "new-password"],
          ["again", "New password again", again, setAgain, "new-password"],
        ] as const
      ).map(([id, label, value, set, auto]) => (
        <div key={id} className="flex max-w-sm flex-col gap-1.5">
          <Label htmlFor={`pw-${id}`}>{label}</Label>
          <Input id={`pw-${id}`} type="password" autoComplete={auto} required maxLength={200} value={value} onChange={(e) => set(e.target.value)} />
        </div>
      ))}
      {message ? (
        <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-sm" : "text-sm text-destructive"}>
          {message.text}
        </p>
      ) : null}
      <Button type="submit" className="self-start" disabled={busy}>
        {busy ? "Changing…" : "Change password"}
      </Button>
    </form>
  )
}
