"use client"

import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Skeleton } from "@workspace/ui/components/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
  UserPlusIcon,
} from "lucide-react"

import { RegisterStudentDialog } from "@/components/students/register-student-dialog"
import { StudentSheet } from "@/components/students/student-sheet"
import { StudentStatusBadge } from "@/components/students/student-status-badge"
import {
  STUDENT_PAGE_SIZE as PAGE_SIZE,
  useStudents,
} from "@/hooks/students/use-students"
import { ApiError } from "@/lib/api-client"

/** The students of the branches the signed-in user may read, from `GET /admin/students`. Search is done by the server; paging asks for one row more than a page to know if there is a next one. */
export function StudentList() {
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  // Wait for a pause in typing before asking the server, and go back to the first page for a new search.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const query = useStudents({ search, page })
  const rows = query.data?.students.slice(0, PAGE_SIZE) ?? null
  const hasNext = (query.data?.students.length ?? 0) > PAGE_SIZE
  const error = query.error
    ? query.error instanceof ApiError
      ? query.error.message
      : "Could not load the students."
    : null
  // Controls wait only while a request is in flight: after a failure they come back, so the person can go to the previous page or try again.
  const pending = query.isFetching && !query.isError

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 sm:p-6">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <CardTitle>Students</CardTitle>
            <CardDescription>
              Students in the branches you can read.
            </CardDescription>
          </div>
          <Button onClick={() => setAdding(true)}>
            <UserPlusIcon data-icon="inline-start" aria-hidden="true" />
            Add student
          </Button>
        </CardHeader>
      </Card>
      <div className="relative max-w-sm">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
        />
        <Input
          aria-label="Search students"
          placeholder="Name, student number or phone"
          className="pl-8"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
      </div>
      {error && (
        <div
          role="alert"
          className="flex items-center gap-3 text-sm text-destructive"
        >
          <p>{error}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
          >
            Try again
          </Button>
        </div>
      )}
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Student no.</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Date of birth</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isPending ? (
              Array.from({ length: 5 }, (_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={4}>
                    <Skeleton className="h-5 w-full" />
                  </TableCell>
                </TableRow>
              ))
            ) : rows?.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={4}
                  className="text-center text-muted-foreground"
                >
                  {search
                    ? "No student matches this search."
                    : "No students yet."}
                </TableCell>
              </TableRow>
            ) : (
              rows?.map((s) => (
                // The row keeps its table semantics; the name is the real button (keyboard and screen readers), and clicking anywhere on the row is a convenience for the mouse.
                <TableRow
                  key={s.id}
                  className="cursor-pointer"
                  onClick={() => {
                    setNote(null)
                    setOpenId(s.id)
                  }}
                >
                  <TableCell className="font-mono text-sm">
                    {s.studentNo}
                  </TableCell>
                  <TableCell className="font-medium">
                    <button
                      type="button"
                      className="rounded-sm text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => setOpenId(s.id)}
                    >
                      {s.fullName}
                    </button>
                  </TableCell>
                  <TableCell>{s.dateOfBirth ?? "—"}</TableCell>
                  <TableCell>
                    <StudentStatusBadge status={s.status} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <RegisterStudentDialog
        open={adding}
        onOpenChange={setAdding}
        onCreated={(id, n) => {
          setAdding(false)
          setNote(n)
          setOpenId(id)
        }}
      />
      <StudentSheet
        studentId={openId}
        note={note}
        onClose={() => {
          setOpenId(null)
          setNote(null)
        }}
      />
      <div className="flex items-center justify-between">
        <span className="text-sm text-muted-foreground">Page {page + 1}</span>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page === 0 || pending}
            onClick={() => setPage((p) => p - 1)}
          >
            <ChevronLeftIcon /> Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!hasNext || pending || error !== null}
            onClick={() => setPage((p) => p + 1)}
          >
            Next <ChevronRightIcon />
          </Button>
        </div>
      </div>
    </div>
  )
}
