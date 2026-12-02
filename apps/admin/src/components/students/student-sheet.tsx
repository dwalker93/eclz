"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Separator } from "@workspace/ui/components/separator"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { CheckIcon, CopyIcon, KeyRoundIcon, UserPlusIcon } from "lucide-react"

import { StudentStatusBadge } from "@/components/students/student-status-badge"
import { api, ApiError } from "@/lib/api-client"
import type { StudentStatus } from "@/lib/students-data"

type Detail = {
  student: { id: string; studentNo: string; fullName: string; status: StudentStatus; dateOfBirth: string | null; userId: string | null }
  guardians: { id: string; fullName: string; phone: string | null; relationship: string | null; isPrimary: boolean }[]
  login: { email: string | null; username: string | null; status: string } | null
}

const message = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.")

/** One student: the basics, the parents, and how the student signs in (give a login, issue a temporary password). Opens from a row of the list. */
export function StudentSheet({ studentId, onClose }: { studentId: string | null; onClose: () => void }) {
  return (
    <Sheet open={studentId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">{studentId ? <Body studentId={studentId} /> : null}</SheetContent>
    </Sheet>
  )
}

function Body({ studentId }: { studentId: string }) {
  const query = useQuery({ queryKey: ["student", studentId], queryFn: ({ signal }) => api<Detail>(`/admin/students/${studentId}`, { signal }) })
  if (query.isPending) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }
  if (query.isError) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 p-4 text-sm text-destructive">
        <p>{message(query.error)}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    )
  }
  const { student, guardians, login } = query.data
  return (
    <>
      <SheetHeader>
        <SheetTitle>{student.fullName}</SheetTitle>
        <SheetDescription className="flex items-center gap-2">
          <span className="font-mono">{student.studentNo}</span>
          <StudentStatusBadge status={student.status} />
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-5 px-4 pb-6 text-sm">
        <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5">
          <dt className="text-muted-foreground">Date of birth</dt>
          <dd>{student.dateOfBirth ?? "—"}</dd>
        </dl>
        <section className="flex flex-col gap-2">
          <h3 className="font-medium">Parents</h3>
          {guardians.length === 0 ? (
            <p className="text-muted-foreground">No parent linked.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {guardians.map((g) => (
                <li key={g.id} className="flex justify-between gap-3">
                  <span>
                    {g.fullName}
                    {g.relationship ? <span className="text-muted-foreground"> · {g.relationship}</span> : null}
                  </span>
                  <span className="font-mono text-muted-foreground">{g.phone ?? "no phone"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <Separator />
        <LoginSection studentId={studentId} login={login} />
      </div>
    </>
  )
}

function LoginSection({ studentId, login }: { studentId: string; login: Detail["login"] }) {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState("")
  const [username, setUsername] = useState("")
  const [issued, setIssued] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["student", studentId] })

  const grant = useMutation({
    mutationFn: () => api(`/admin/students/${studentId}/login`, { method: "POST", body: { ...(email.trim() ? { email: email.trim() } : {}), ...(username.trim() ? { username: username.trim() } : {}) } }),
    onSuccess: () => {
      setEmail("")
      setUsername("")
      return refresh()
    },
  })
  const issue = useMutation({
    mutationFn: () => api<{ password: string }>(`/admin/students/${studentId}/temporary-password`, { method: "POST" }),
    onSuccess: (r) => {
      setIssued(r.password)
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

  if (!login) {
    return (
      <section className="flex flex-col gap-3">
        <h3 className="font-medium">Student sign-in</h3>
        <p className="text-muted-foreground">This student has no login yet. Give an email, a username, or both; then issue a temporary password.</p>
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            grant.mutate()
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="grant-email">Email</Label>
            <Input id="grant-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="grant-username">Username</Label>
            <Input id="grant-username" autoComplete="off" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
            <p className="text-xs text-muted-foreground">At least 3 characters.</p>
          </div>
          {grant.isError ? (
            <p role="alert" className="text-destructive">
              {message(grant.error)}
            </p>
          ) : null}
          <Button type="submit" disabled={grant.isPending || (!email.trim() && !username.trim())}>
            <UserPlusIcon data-icon="inline-start" aria-hidden="true" />
            {grant.isPending ? "Creating…" : "Give a login"}
          </Button>
        </form>
      </section>
    )
  }

  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-medium">Student sign-in</h3>
      <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5">
        <dt className="text-muted-foreground">Username</dt>
        <dd>{login.username ?? "—"}</dd>
        <dt className="text-muted-foreground">Email</dt>
        <dd className="break-all">{login.email ?? "—"}</dd>
      </dl>
      <p className="text-muted-foreground">A temporary password replaces any current one and signs the student out everywhere. The student should change it after signing in.</p>
      {issued ? (
        <div role="status" className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">Shown only now. Give it to the student; it cannot be read again.</p>
          <div className="flex items-center justify-between gap-2">
            <code className="font-mono text-base tracking-wide select-all">{issued}</code>
            <Button type="button" variant="outline" size="sm" onClick={() => void copy(issued)}>
              {copied ? <CheckIcon data-icon="inline-start" aria-hidden="true" /> : <CopyIcon data-icon="inline-start" aria-hidden="true" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      ) : null}
      {issue.isError ? (
        <p role="alert" className="text-destructive">
          {message(issue.error)}
        </p>
      ) : null}
      <Button
        type="button"
        variant={issued ? "outline" : "default"}
        disabled={issue.isPending}
        onClick={() => {
          if (!issued || window.confirm("Issue a new temporary password? The one above stops working.")) issue.mutate()
        }}
      >
        <KeyRoundIcon data-icon="inline-start" aria-hidden="true" />
        {issue.isPending ? "Issuing…" : issued ? "Issue another" : "Issue temporary password"}
      </Button>
    </section>
  )
}
