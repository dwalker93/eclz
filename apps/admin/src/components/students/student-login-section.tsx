"use client"

import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  Link2Icon,
  ShieldCheckIcon,
  UserPlusIcon,
} from "lucide-react"

import { SectionTitle } from "@/components/students/section-title"
import { useGrantStudentLogin } from "@/hooks/students/use-grant-student-login"
import { useIssueStudentPassword } from "@/hooks/students/use-issue-student-password"
import type { StudentDetail } from "@/hooks/students/types"
import { ApiError } from "@/lib/api-client"

const message = (e: unknown) =>
  e instanceof ApiError ? e.message : "Something went wrong. Try again."

/** The title of the portal section and whether the student has a login. */
function PortalHeading({ linked }: { linked: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <SectionTitle
        icon={<Link2Icon aria-hidden="true" />}
        title="Portal account"
      />
      {linked ? (
        <Badge
          variant="outline"
          className="gap-1.5 rounded-full border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
        >
          <ShieldCheckIcon aria-hidden="true" />
          Linked user
        </Badge>
      ) : (
        <Badge variant="outline" className="rounded-full">
          No login linked
        </Badge>
      )}
    </div>
  )
}

/** How the student signs in: give a login, issue a temporary password. The password is shown once and never kept. */
export function LoginSection({
  studentId,
  login,
  refreshing,
  onRefresh,
}: {
  studentId: string
  login: StudentDetail["login"]
  refreshing: boolean
  onRefresh: () => void
}) {
  const [email, setEmail] = useState("")
  const [username, setUsername] = useState("")
  const [issued, setIssued] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  // Set when a new password was asked for while an earlier one was on screen: if that request fails, the earlier one may or may not still work.
  const [replacedUnsure, setReplacedUnsure] = useState(false)
  // Set the moment the login is created. If the details refresh that follows fails, `login` stays empty although the login exists: the grant form must not be
  // shown again (a second submit would fail or, worse, look like it did something), so a success state with a refresh action takes its place.
  const [granted, setGranted] = useState(false)

  const grant = useGrantStudentLogin(studentId, {
    onSuccess: () => {
      setGranted(true)
      setEmail("")
      setUsername("")
    },
  })
  // The moment a replacement is asked for, the password on screen is taken away: the server may replace it at any point from here, so it must not be copied
  // or handed over any more. Only the replacement that comes back (onSuccess) can be.
  const issue = useIssueStudentPassword(studentId, {
    onMutate: () => {
      setReplacedUnsure(issued !== null)
      setIssued(null)
      setCopied(false)
    },
    onSuccess: (password) => {
      setReplacedUnsure(false)
      setIssued(password)
      setCopied(false)
    },
  })

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  if (!login && granted) {
    return (
      <section className="flex flex-col gap-3">
        <PortalHeading linked />
        <p role="status" className="text-muted-foreground">
          The login was created. The details have not refreshed yet, so the
          sign-in options are not shown.
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={refreshing}
          onClick={onRefresh}
        >
          {refreshing ? "Refreshing…" : "Refresh details"}
        </Button>
      </section>
    )
  }

  if (!login) {
    return (
      <section className="flex flex-col gap-3">
        <PortalHeading linked={false} />
        <p className="text-muted-foreground">
          This student has no login yet. Give an email, a username, or both;
          then issue a temporary password.
        </p>
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            grant.mutate({
              ...(email.trim() ? { email: email.trim() } : {}),
              ...(username.trim() ? { username: username.trim() } : {}),
            })
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="grant-email">Email</Label>
            <Input
              id="grant-email"
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="grant-username">Username</Label>
            <Input
              id="grant-username"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              At least 3 characters.
            </p>
          </div>
          {grant.isError ? (
            <p role="alert" className="text-destructive">
              {message(grant.error)}
            </p>
          ) : null}
          <Button
            type="submit"
            disabled={grant.isPending || (!email.trim() && !username.trim())}
          >
            <UserPlusIcon data-icon="inline-start" aria-hidden="true" />
            {grant.isPending ? "Creating…" : "Give a login"}
          </Button>
        </form>
      </section>
    )
  }

  return (
    <section className="flex flex-col gap-3">
      <PortalHeading linked />
      <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5">
        <dt className="text-muted-foreground">Username</dt>
        <dd>{login.username ?? "—"}</dd>
        <dt className="text-muted-foreground">Email</dt>
        <dd className="break-all">{login.email ?? "—"}</dd>
      </dl>
      <p className="text-muted-foreground">
        A temporary password replaces any current one and signs the student out
        everywhere. The student should change it after signing in.
      </p>
      {issued ? (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3"
        >
          <p className="text-xs text-muted-foreground">
            Shown only now. Give it to the student; it cannot be read again.
          </p>
          <div className="flex items-center justify-between gap-2">
            <code className="font-mono text-base tracking-wide select-all">
              {issued}
            </code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void copy(issued)}
            >
              {copied ? (
                <CheckIcon data-icon="inline-start" aria-hidden="true" />
              ) : (
                <CopyIcon data-icon="inline-start" aria-hidden="true" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      ) : null}
      {issue.isError ? (
        <p role="alert" className="text-destructive">
          {message(issue.error)}
          {replacedUnsure
            ? " The password shown before may already have stopped working, so it is no longer shown: issue a new one and give that to the student."
            : ""}
        </p>
      ) : null}
      <Button
        type="button"
        variant={issued ? "outline" : "default"}
        disabled={issue.isPending}
        onClick={() => {
          if (
            !issued ||
            window.confirm(
              "Issue a new temporary password? The one above stops working."
            )
          )
            issue.mutate()
        }}
      >
        <KeyRoundIcon data-icon="inline-start" aria-hidden="true" />
        {issue.isPending
          ? "Issuing…"
          : issued
            ? "Issue another"
            : "Issue temporary password"}
      </Button>
    </section>
  )
}
