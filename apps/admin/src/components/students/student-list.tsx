"use client"

import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon } from "lucide-react"

import { StudentStatusBadge } from "@/components/students/student-status-badge"
import { api, ApiError } from "@/lib/api-client"
import type { StudentStatus } from "@/lib/students-data"

const PAGE_SIZE = 20

type StudentRow = { id: string; studentNo: string; fullName: string; status: StudentStatus; dateOfBirth: string | null }

/** The students of the branches the signed-in user may read, from `GET /admin/students`. Search is done by the server; paging asks for one row more than a page to know if there is a next one. */
export function StudentList() {
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [rows, setRows] = useState<StudentRow[] | null>(null)
  const [hasNext, setHasNext] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  // Wait for a pause in typing before asking the server, and go back to the first page for a new search.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  useEffect(() => {
    const controller = new AbortController()
    setRows(null)
    setError(null)
    const qs = new URLSearchParams({ limit: String(PAGE_SIZE + 1), offset: String(page * PAGE_SIZE) })
    if (search) qs.set("q", search)
    api<{ students: StudentRow[] }>(`/admin/students?${qs}`, { signal: controller.signal })
      .then((r) => {
        setHasNext(r.students.length > PAGE_SIZE)
        setRows(r.students.slice(0, PAGE_SIZE))
      })
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "AbortError") return
        setError(e instanceof ApiError ? e.message : "Could not load the students.")
      })
    return () => controller.abort()
  }, [search, page, attempt])

  // Pending only while a request is in flight: after a failure the controls come back, so the person can go to the previous page or try again.
  const pending = rows === null && error === null

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 sm:p-6">
      <Card>
        <CardHeader>
          <CardTitle>Students</CardTitle>
          <CardDescription>Students in the branches you can read.</CardDescription>
        </CardHeader>
      </Card>
      <div className="relative max-w-sm">
        <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
        <Input aria-label="Search students" placeholder="Name, student number or phone" className="pl-8" value={input} onChange={(e) => setInput(e.target.value)} />
      </div>
      {error && (
        <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
          <p>{error}</p>
          <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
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
            {rows === null && !error
              ? Array.from({ length: 5 }, (_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={4}>
                      <Skeleton className="h-5 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              : rows?.length === 0
                ? (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center text-muted-foreground">
                        {search ? "No student matches this search." : "No students yet."}
                      </TableCell>
                    </TableRow>
                  )
                : rows?.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-mono text-sm">{s.studentNo}</TableCell>
                      <TableCell className="font-medium">{s.fullName}</TableCell>
                      <TableCell>{s.dateOfBirth ?? "—"}</TableCell>
                      <TableCell>
                        <StudentStatusBadge status={s.status} />
                      </TableCell>
                    </TableRow>
                  ))}
          </TableBody>
        </Table>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-sm text-muted-foreground">Page {page + 1}</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page === 0 || pending} onClick={() => setPage((p) => p - 1)}>
            <ChevronLeftIcon /> Previous
          </Button>
          <Button variant="outline" size="sm" disabled={!hasNext || pending || error !== null} onClick={() => setPage((p) => p + 1)}>
            Next <ChevronRightIcon />
          </Button>
        </div>
      </div>
    </div>
  )
}
