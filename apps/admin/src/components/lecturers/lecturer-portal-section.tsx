"use client"

import { useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"

import { useGrantLecturerLogin, useIssueLecturerPassword, useLecturerLogin, useSetLecturerPortal } from "@/hooks/lecturers/use-lecturer-portal"
import { ApiError } from "@/lib/api-client"

const message = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.")

function Problem({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {message(error)}
    </p>
  ) : null
}

/** Portal access in the order it is set up: a login, a temporary password, then the switch. */
export function LecturerPortalSection({ lecturerId, portalEnabled }: { lecturerId: string; portalEnabled: boolean }) {
  const login = useLecturerLogin(lecturerId)

  if (login.data === undefined) {
    return login.isError ? (
      <div className="flex flex-col items-start gap-2">
        <Problem error={login.error} />
        <Button variant="outline" size="sm" onClick={() => void login.refetch()}>
          Try again
        </Button>
      </div>
    ) : (
      <p className="text-sm text-muted-foreground">Loading…</p>
    )
  }
  return login.data === null ? (
    <GiveLogin key={lecturerId} lecturerId={lecturerId} refreshing={login.isFetching} onRefresh={() => void login.refetch()} />
  ) : (
    <Access lecturerId={lecturerId} login={login.data} portalEnabled={portalEnabled} />
  )
}

function GiveLogin({ lecturerId, refreshing, onRefresh }: { lecturerId: string; refreshing: boolean; onRefresh: () => void }) {
  const [email, setEmail] = useState("")
  const [username, setUsername] = useState("")
  const grant = useGrantLecturerLogin(lecturerId)
  // The login exists from here on, even if reading it back failed: the form must not offer to create it again.
  if (grant.isSuccess)
    return (
      <div className="flex flex-col items-start gap-2 text-sm">
        <p role="status" className="text-muted-foreground">
          The login was created. The details have not refreshed yet.
        </p>
        <Button variant="outline" size="sm" disabled={refreshing} onClick={onRefresh}>
          {refreshing ? "Refreshing…" : "Refresh details"}
        </Button>
      </div>
    )
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        grant.mutate({ ...(email.trim() ? { email: email.trim() } : {}), ...(username.trim() ? { username: username.trim() } : {}) })
      }}
    >
      <p className="text-sm text-muted-foreground">No login yet. Step 1: give an email, a username, or both.</p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="lecturer-email">Email</Label>
        <Input id="lecturer-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="lecturer-username">Username</Label>
        <Input id="lecturer-username" autoComplete="off" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
      </div>
      <Problem error={grant.error} />
      <Button type="submit" className="self-start" disabled={grant.isPending || (!email.trim() && !username.trim())}>
        {grant.isPending ? "Creating…" : "Give a login"}
      </Button>
    </form>
  )
}

function Access({ lecturerId, login, portalEnabled }: { lecturerId: string; login: { email: string | null; username: string | null; hasPassword: boolean }; portalEnabled: boolean }) {
  const [issued, setIssued] = useState<string | null>(null)
  const issue = useIssueLecturerPassword(lecturerId)
  const portal = useSetLecturerPortal(lecturerId)

  function newPassword() {
    if (login.hasPassword && !window.confirm("Issue a new temporary password? The current one stops working and the lecturer is signed out.")) return
    // Taken off the screen first: from here the old one may no longer work.
    setIssued(null)
    issue.mutate(undefined, { onSuccess: (r) => setIssued(r.password) })
  }

  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">Username</dt>
        <dd>{login.username ?? "—"}</dd>
        <dt className="text-muted-foreground">Email</dt>
        <dd className="break-all">{login.email ?? "—"}</dd>
        <dt className="text-muted-foreground">Password</dt>
        <dd>{login.hasPassword ? "Set" : "Not issued yet"}</dd>
        <dt className="text-muted-foreground">Portal access</dt>
        <dd>{portalEnabled ? "On" : "Off"}</dd>
      </dl>
      {issued ? (
        <div role="status" className="flex flex-col gap-1 rounded-lg border bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">Shown only now. Give it to the lecturer; it cannot be read again.</p>
          <code className="font-mono text-base tracking-wide select-all">{issued}</code>
        </div>
      ) : null}
      <Problem error={issue.error ?? portal.error} />
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={issue.isPending} onClick={newPassword}>
          {issue.isPending ? "Issuing…" : "Issue temporary password"}
        </Button>
        <Button variant={portalEnabled ? "outline" : "default"} disabled={portal.isPending} onClick={() => portal.mutate(!portalEnabled)}>
          {portal.isPending ? "Saving…" : portalEnabled ? "Turn portal access off" : "Turn portal access on"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        The lecturer signs in on the portal site with the username or email and the temporary password, then changes it under My Profile.
      </p>
    </div>
  )
}
