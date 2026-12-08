"use client"

import { useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Separator } from "@workspace/ui/components/separator"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { CheckIcon, CopyIcon, KeyRoundIcon, UserPlusIcon } from "lucide-react"

import { StudentEnrollmentsSection } from "@/components/enrollments/student-enrollments-section"
import { StudentGradeSection } from "@/components/students/student-grade-section"
import { StudentGuardiansSection } from "@/components/students/student-guardians-section"
import { StudentProfileSection } from "@/components/students/student-profile-section"
import { StudentStatusBadge } from "@/components/students/student-status-badge"
import { useGrantStudentLogin } from "@/hooks/students/use-grant-student-login"
import { useIssueStudentPassword } from "@/hooks/students/use-issue-student-password"
import { useStudent } from "@/hooks/students/use-student"
import type { StudentDetail } from "@/hooks/students/types"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate } from "@/lib/students-data"

const message = (e: unknown) =>
  e instanceof ApiError ? e.message : "Something went wrong. Try again."

/** One student: the basics, the parents, and how the student signs in (give a login, issue a temporary password). Opens from a row of the list. */
export function StudentSheet({
  studentId,
  note = null,
  onClose,
}: {
  studentId: string | null
  /** A line shown at the top, e.g. after registering: a known parent was linked. */
  note?: string | null
  onClose: () => void
}) {
  return (
    <Sheet
      open={studentId !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {studentId ? <Body studentId={studentId} note={note} /> : null}
      </SheetContent>
    </Sheet>
  )
}

function Body({ studentId, note }: { studentId: string; note: string | null }) {
  const query = useStudent(studentId)
  if (query.isPending) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }
  // A refresh that failed while the details are on screen keeps them (and the temporary password just issued, which cannot be read again) and says so inline.
  // The panel is replaced by the error only when there is nothing to show yet, or the server now refuses this person (signed out, or no longer allowed).
  const refused =
    query.error instanceof ApiError &&
    (query.error.status === 401 || query.error.status === 403)
  if (query.isError && (!query.data || refused)) {
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-3 p-4 text-sm text-destructive"
      >
        <p>{message(query.error)}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
        >
          Try again
        </Button>
      </div>
    )
  }
  const { student, guardians, login, branches, levels } = query.data!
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
        {query.isError ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 text-destructive"
          >
            <p>
              Could not refresh these details: {message(query.error)} What is
              shown may be out of date.
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : null}
        {note ? (
          <p role="status" className="text-muted-foreground">
            {note}
          </p>
        ) : null}
        <StudentProfileSection student={student} />
        <Separator />
        <StudentGuardiansSection studentId={studentId} guardians={guardians} />
        <Separator />
        <StudentGradeSection studentId={studentId} levels={levels} />
        <Separator />
        <section className="flex flex-col gap-2">
          <h3 className="font-medium">Branches</h3>
          <ul className="flex flex-col gap-1">
            {branches.map((b) => (
              <li key={b.branchId}>
                {b.name}
                {b.isPrimary ? (
                  <span className="text-muted-foreground"> · primary</span>
                ) : null}
                <span className="text-muted-foreground">
                  {" "}
                  · since {formatDisplayDate(b.joinedOn)}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <Separator />
        <StudentEnrollmentsSection
          studentId={studentId}
          studentName={student.fullName}
        />
        <Separator />
        <LoginSection
          studentId={studentId}
          login={login}
          refreshing={query.isFetching}
          onRefresh={() => void query.refetch()}
        />
      </div>
    </>
  )
}

function LoginSection({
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
        <h3 className="font-medium">Student sign-in</h3>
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
        <h3 className="font-medium">Student sign-in</h3>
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
      <h3 className="font-medium">Student sign-in</h3>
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
