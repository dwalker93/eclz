"use client"

import { useEffect, useState, type FormEvent } from "react"
import { useTheme } from "next-themes"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"

import { PortalPageHeader } from "@/components/portal-page-header"
import { api, ApiError } from "@/lib/api-client"

const THEMES = [
  ["light", "Light"],
  ["dark", "Dark"],
  ["system", "Same as this device"],
] as const

export function AccountSettings() {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader title="Account settings" description="Your password, and how the portal looks on this device." />
      <PasswordForm />
      <Appearance />
    </main>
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
    if (!current || !next) return setMessage({ ok: false, text: "Fill in your current and new passwords." })
    if (next !== again) return setMessage({ ok: false, text: "The two new passwords are not the same." })
    setBusy(true)
    setMessage(null)
    try {
      await api("/auth/change-password", { method: "POST", body: { currentPassword: current, newPassword: next } })
      setCurrent("")
      setNext("")
      setAgain("")
      setMessage({ ok: true, text: "Password changed. Any other device you were signed in on has been signed out." })
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : "Could not change the password. Try again." })
    }
    setBusy(false)
  }

  const fields = [
    ["current", "Current password", current, setCurrent, "current-password"],
    ["next", "New password", next, setNext, "new-password"],
    ["again", "New password again", again, setAgain, "new-password"],
  ] as const

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">Change password</h2>
      {fields.map(([id, label, value, set, auto]) => (
        <div key={id} className="flex max-w-sm flex-col gap-1.5">
          <Label htmlFor={`password-${id}`}>{label}</Label>
          <Input id={`password-${id}`} type="password" autoComplete={auto} maxLength={200} value={value} onChange={(e) => set(e.target.value)} />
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

function Appearance() {
  const { theme, setTheme } = useTheme()
  // The chosen theme is only known in the browser.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return (
    <section aria-labelledby="appearance" className="flex flex-col gap-3 rounded-lg border p-4">
      <h2 id="appearance" className="text-lg font-semibold">Appearance</h2>
      <div className="flex flex-wrap gap-2">
        {THEMES.map(([value, label]) => (
          <Button key={value} type="button" variant={mounted && theme === value ? "default" : "outline"} aria-pressed={mounted && theme === value} onClick={() => setTheme(value)}>
            {label}
          </Button>
        ))}
      </div>
    </section>
  )
}
