"use client"

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useEffect, useRef, useState, type FormEvent } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button, buttonVariants } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { cn } from "@workspace/ui/lib/utils"
import {
  ArrowLeftIcon,
  EyeIcon,
  EyeOffIcon,
  GraduationCapIcon,
  LogInIcon,
  TriangleAlertIcon,
} from "lucide-react"

import { api, ApiError } from "@/lib/api-client"
import { afterSignIn } from "@/lib/safe-next"

type Restriction = "set_password" | "mfa_setup" | null
type Summary = { restriction: Restriction; portals: Record<string, boolean> }
/** Sign-in gives a session, or (for an account with an authenticator) only a challenge that the code turns into a session. */
type SignedIn = Summary | { mfaRequired: true }
type Step = "credentials" | "first_code" | "set_password" | "mfa"

export function SignIn() {
  const params = useSearchParams()
  const [step, setStep] = useState<Step>("credentials")
  // A parent's first sign-in is the phone number and a code sent to it; after that it is the phone (or username) and the password.
  const [firstTime, setFirstTime] = useState(false)
  const [identifier, setIdentifier] = useState("")
  const [phone, setPhone] = useState("")
  const [password, setPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [code, setCode] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  // Counts sign-ins started on this page, so a session check that began earlier cannot send the visitor away after a newer sign-in has begun.
  const attempts = useRef(0)
  // Moves on when the visitor changes the number or starts again, so an answer to an earlier request changes nothing on the screen.
  const flow = useRef(0)

  // Someone who is already signed in has no use for this page (Back from the portal, or a bookmark): send them to their portal. Also when the browser shows
  // the page from its back/forward cache, where nothing else would run. A restricted session, or one with no portal here, stays on this page.
  useEffect(() => {
    let cancelled = false
    const check = () => {
      const attempt = attempts.current
      return api<Summary>("/auth/me")
        .then((s) => {
          if (cancelled || attempt !== attempts.current) return
          // A session that still has to set its first password goes back to that step (a reload would otherwise show the credentials form for a signed-in visitor).
          if (s.restriction === "set_password") return setStep("set_password")
          const to = s.restriction === null ? afterSignIn(params.get("next"), s.portals) : null
          if (to) window.location.assign(to)
        })
        .catch(() => undefined)
    }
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

  /** A signed-in session that has nothing left to ask for goes to its portal; one that is restricted goes to the step it needs. */
  async function proceed(s: Summary) {
    setCode("")
    if (s.restriction === "set_password") return setStep("set_password")
    if (s.restriction === "mfa_setup") {
      throw new ApiError(0, "mfa_setup", "This account must set up an authenticator app first. Do that in the staff app, then sign in here again.")
    }
    const to = afterSignIn(params.get("next"), s.portals)
    if (!to) {
      // Signed in, but nothing here is open to this account (staff-only, or the portal is switched off): do not leave a session behind.
      await api("/auth/sign-out", { method: "POST" }).catch(() => undefined)
      throw new ApiError(0, "no_portal", "This account has no access to the portal. Staff sign in with the staff app.")
    }
    window.location.assign(to)
  }

  /** Asks for a code. The server answers the same for any number, so this says no more than that. */
  async function sendCode() {
    const asked = flow.current
    await api("/auth/first-login/code", { method: "POST", body: { phone } })
    if (asked !== flow.current) return
    setCode("")
    setNotice("If this number is registered, we've sent a code by SMS. It works for 10 minutes.")
    setStep("first_code")
  }

  function sendAgain() {
    const asked = flow.current
    setBusy(true)
    setError(null)
    setNotice(null)
    void sendCode()
      .catch((e) => {
        if (asked === flow.current) setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.")
      })
      .finally(() => setBusy(false))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    attempts.current++
    const asked = flow.current
    setBusy(true)
    setError(null)
    void (async () => {
      try {
        if (step === "credentials" && firstTime) {
          await sendCode()
        } else if (step === "first_code") {
          await proceed(await api<Summary>("/auth/first-login", { method: "POST", body: { phone, code: code.trim() } }))
        } else if (step === "credentials") {
          const s = await api<SignedIn>("/auth/sign-in", { method: "POST", body: { identifier: identifier.trim(), password } })
          setPassword("")
          if ("mfaRequired" in s) {
            setStep("mfa")
            return
          }
          await proceed(s)
        } else if (step === "set_password") {
          const s = await api<Summary>("/auth/set-password", { method: "POST", body: { newPassword } })
          setNewPassword("")
          await proceed(s)
        } else {
          await proceed(await api<Summary>("/auth/mfa/verify", { method: "POST", body: { code: code.trim() } }))
        }
      } catch (e) {
        if (asked !== flow.current) return
        // The code step has no session behind it, only a challenge that lasts ten minutes: when it is gone, start again.
        if (e instanceof ApiError && e.status === 401 && step === "mfa") {
          setStep("credentials")
          setCode("")
        }
        setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.")
      } finally {
        setBusy(false)
      }
    })()
  }

  return (
    <main className="flex min-h-dvh flex-col">
      <header className="border-b">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <GraduationCapIcon className="size-4" aria-hidden="true" />
            </span>
            <span className="text-sm font-semibold">ECLZ</span>
          </Link>
          <Link
            href="/"
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
          >
            <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
            Back to home
          </Link>
        </div>
      </header>

      <section className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <div className="flex w-full max-w-md flex-col gap-4">
          <Card className="gap-0 py-0">
            <CardHeader className="border-b px-5 py-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="rounded-full">
                  Public portal
                </Badge>
              </div>
              <CardTitle className="text-xl">Sign in</CardTitle>
              <CardDescription>
                Students, lecturers and guardians all sign in here. Portal
                access depends on your linked role and the institute&apos;s
                enabled settings.
              </CardDescription>
            </CardHeader>

            <CardContent className="p-5">
              <form noValidate onSubmit={submit} className="flex flex-col gap-4">
                {step === "credentials" && firstTime ? (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="sign-in-phone">Phone number</Label>
                    <Input id="sign-in-phone" name="phone" type="tel" autoComplete="tel" inputMode="tel" value={phone} onChange={(e) => { flow.current++; setPhone(e.target.value) }} placeholder="077 123 4567" required />
                    <p className="text-xs text-muted-foreground">Use the phone number your institute has for you. We send a code to it, then you choose a password.</p>
                  </div>
                ) : null}

                {step === "credentials" && !firstTime ? (
                  <>
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="sign-in-identifier">Email, username or phone</Label>
                      <Input id="sign-in-identifier" name="identifier" autoComplete="username" autoCapitalize="none" spellCheck={false} value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="sign-in-password">Password</Label>
                      <div className="relative">
                        <Input id="sign-in-password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="pr-9" required />
                        <Button type="button" variant="ghost" size="icon-sm" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} className="absolute top-1/2 right-1 -translate-y-1/2">
                          {showPassword ? <EyeOffIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
                        </Button>
                      </div>
                    </div>
                  </>
                ) : null}

                {step === "first_code" ? (
                  <div className="flex flex-col gap-2">
                    <p role="status" className="text-sm text-muted-foreground">{notice}</p>
                    <Label htmlFor="sign-in-sms-code">Code from the SMS</Label>
                    <Input id="sign-in-sms-code" name="sms-code" inputMode="numeric" autoComplete="one-time-code" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} required />
                    <Button type="button" variant="link" size="xs" className="self-start px-0" disabled={busy} onClick={sendAgain}>
                      Send a new code
                    </Button>
                  </div>
                ) : null}

                {step === "set_password" ? (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="sign-in-new-password">New password</Label>
                    <Input id="sign-in-new-password" name="new-password" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={10} required />
                    <p className="text-xs text-muted-foreground">At least 10 characters.</p>
                  </div>
                ) : null}

                {step === "mfa" ? (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="sign-in-code">Code</Label>
                    <Input id="sign-in-code" name="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
                    <p className="text-xs text-muted-foreground">The 6-digit code from your authenticator app, or a recovery code.</p>
                  </div>
                ) : null}

                {error ? (
                  <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
                    <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    {error}
                  </p>
                ) : null}

                <Button type="submit" className="w-full" disabled={busy}>
                  <LogInIcon data-icon="inline-start" aria-hidden="true" />
                  {busy ? "Please wait…" : step === "credentials" ? (firstTime ? "Send code" : "Sign in") : "Continue"}
                </Button>
              </form>
            </CardContent>

            <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-4 text-xs text-muted-foreground">
              {step === "credentials" ? (
                <Button type="button" variant="link" size="xs" onClick={() => { flow.current++; setFirstTime((v) => !v); setError(null) }}>
                  {firstTime ? "I already have a password" : "First time here? Parents sign in with a phone number"}
                </Button>
              ) : (
                <Button type="button" variant="link" size="xs" onClick={() => { flow.current++; setStep("credentials"); setError(null); setNotice(null); setCode("") }}>
                  Start again
                </Button>
              )}
              <Link href="/" className={cn(buttonVariants({ variant: "link", size: "xs" }))}>
                Continue as guest
              </Link>
            </CardFooter>
          </Card>

        </div>
      </section>
    </main>
  )
}
