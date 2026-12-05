"use client"

import { useEffect, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"

import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"

import { api, ApiError } from "@/lib/api-client"
import { safeNext } from "@/lib/safe-next"

type Restriction = "set_password" | "mfa_setup" | null
type Summary = { restriction: Restriction; portals: Record<string, boolean> }
/** Sign-in gives a session, or (for an account with an authenticator) only a challenge that the code turns into a session. */
type SignedIn = Summary | { mfaRequired: true }
type Step = "credentials" | "set_password" | "mfa" | "mfa_setup"

export function LoginForm() {
  const params = useSearchParams()
  const [step, setStep] = useState<Step>("credentials")
  const [identifier, setIdentifier] = useState("")
  const [password, setPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [code, setCode] = useState("")
  const [enrol, setEnrol] = useState<{ secret: string; uri: string } | null>(null)
  // The recovery codes come with the setup key but are shown only after the first code was accepted.
  const [pendingRecovery, setPendingRecovery] = useState<string[] | null>(null)
  const [recovery, setRecovery] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // True from the moment the recovery codes are to be shown until the person has saved them. The session check below reads it: it must not leave this page
  // while the codes are on screen (a back/forward cache restore would otherwise take them away before they were saved).
  const recoveryShown = useRef(false)

  const finish = () => window.location.assign(safeNext(params.get("next")))

  // Someone who is already signed in has no use for this page (Back from the dashboard, or a bookmark): send them on. Checked when the page opens and again
  // when the browser shows it from its back/forward cache, where nothing else would run. A session that is restricted or not for this app stays here.
  useEffect(() => {
    let cancelled = false
    const check = () =>
      api<Summary>("/auth/me")
        .then((s) => {
          if (!cancelled && !recoveryShown.current && s.restriction === null && s.portals.admin) finish()
        })
        .catch(() => undefined)
    void check()
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) void check()
    }
    window.addEventListener("pageshow", onShow)
    return () => {
      cancelled = true
      window.removeEventListener("pageshow", onShow)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** `currentPassword` is what the account's password is right now: starting the authenticator setup asks for it. */
  async function goTo(restriction: Restriction, currentPassword: string) {
    setCode("")
    if (restriction === null) return finish()
    if (restriction === "mfa_setup") {
      const r = await api<{ secret: string; uri: string; recoveryCodes: string[] }>("/auth/mfa/begin", { method: "POST", body: { password: currentPassword } })
      setEnrol({ secret: r.secret, uri: r.uri })
      setPendingRecovery(r.recoveryCodes)
    }
    setStep(restriction)
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      // The code step has no session behind it, only a challenge that lasts ten minutes: when it is gone, start again.
      if (e instanceof ApiError && e.status === 401 && step === "mfa") {
        setStep("credentials")
        setCode("")
      }
      setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.")
    } finally {
      setBusy(false)
    }
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    void run(async () => {
      if (step === "credentials") {
        const s = await api<SignedIn>("/auth/sign-in", { method: "POST", body: { identifier, password } })
        const typed = password
        setPassword("")
        if ("mfaRequired" in s) {
          setCode("")
          setStep("mfa")
          return
        }
        await goTo(s.restriction, typed)
      } else if (step === "set_password") {
        const s = await api<Summary>("/auth/set-password", { method: "POST", body: { newPassword } })
        const typed = newPassword
        setNewPassword("")
        await goTo(s.restriction, typed)
      } else if (step === "mfa") {
        const s = await api<Summary>("/auth/mfa/verify", { method: "POST", body: { code: code.trim() } })
        await goTo(s.restriction, "")
      } else if (step === "mfa_setup") {
        // Set before the request: confirming replaces the session, so a session check that lands while it is in flight (or just after it, before the codes are
        // on screen) would otherwise send the person away. A failed confirm leaves it set; the page stays on this step either way.
        recoveryShown.current = true
        await api<Summary>("/auth/mfa/confirm", { method: "POST", body: { code: code.trim() } })
        setRecovery(pendingRecovery ?? [])
        setPendingRecovery(null)
      }
    })
  }

  if (recovery) {
    return (
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Save your recovery codes</CardTitle>
          <CardDescription>Each works once if you lose your authenticator app. They are shown only now.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <ul className="grid grid-cols-2 gap-2 font-mono text-sm">
            {recovery.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <Button onClick={finish}>I have saved them</Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>{step === "credentials" ? "Sign in" : step === "set_password" ? "Set your password" : step === "mfa" ? "Enter your code" : "Set up your authenticator"}</CardTitle>
        <CardDescription>
          {step === "credentials" && "Use your email, username or phone number."}
          {step === "set_password" && "Choose a password of at least 10 characters."}
          {step === "mfa" && "The 6-digit code from your authenticator app, or a recovery code."}
          {step === "mfa_setup" && "Add this account to an authenticator app, then enter the first code it shows."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4">
          {step === "credentials" && (
            <>
              <div className="grid gap-2">
                <Label htmlFor="identifier">Email, username or phone</Label>
                <Input id="identifier" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="password">Password</Label>
                <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
            </>
          )}
          {step === "set_password" && (
            <div className="grid gap-2">
              <Label htmlFor="new-password">New password</Label>
              <Input id="new-password" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={10} />
            </div>
          )}
          {step === "mfa_setup" && enrol && (
            <div className="grid gap-2 text-sm">
              <span>Setup key</span>
              <code className="rounded-md bg-muted p-2 font-mono text-xs break-all">{enrol.secret}</code>
              <a className="text-primary underline" href={enrol.uri}>Open in an authenticator app on this device</a>
            </div>
          )}
          {(step === "mfa" || step === "mfa_setup") && (
            <div className="grid gap-2">
              <Label htmlFor="code">Code</Label>
              <Input id="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? "Please wait…" : step === "credentials" ? "Sign in" : "Continue"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
