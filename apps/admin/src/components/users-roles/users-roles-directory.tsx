"use client"

import { useEffect, useMemo, useState } from "react"
import type { KeyboardEvent, ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem } from "@workspace/ui/components/pagination"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { ChevronLeftIcon, ChevronRightIcon, InfoIcon, KeyRoundIcon, PencilIcon, PlusIcon, RefreshCwIcon, SearchIcon, ShieldIcon, TriangleAlertIcon, Trash2Icon, UsersIcon, XIcon } from "lucide-react"

import { AssignRoleDialog } from "@/components/users-roles/assign-role-dialog"
import { RoleEditorDialog } from "@/components/users-roles/role-editor-dialog"
import { DeleteRoleDialog, DisableUserDialog, EnableUserDialog, ResetMfaDialog, RevokeRoleDialog } from "@/components/users-roles/user-action-dialogs"
import { UserDetailSheet } from "@/components/users-roles/user-detail-sheet"
import { useOrganization } from "@/hooks/organization/use-organization"
import { formatInstant } from "@/hooks/payments/payment-view"
import { clampPage, pageCount, shownRange } from "@/hooks/exams/exam-view"
import type { RoleRow, UserAssignment, UserDetail, UserRow } from "@/hooks/users-roles/types"
import { usePermissions, useRoles, useSignedInPerson, useUsers } from "@/hooks/users-roles/use-users-roles"
import { ALL, USER_PAGE_SIZE, groupPermissions, hasActiveFilters, holdersText, kindLabels, roleCountText, statusLabels } from "@/hooks/users-roles/users-roles-view"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"

type Tab = "users" | "roles" | "permissions"
const tabOrder: Tab[] = ["users", "roles", "permissions"]
const tabLabels: Record<Tab, string> = { users: "Users", roles: "Roles", permissions: "Permissions" }
const tabIcons: Record<Tab, ReactNode> = { users: <UsersIcon aria-hidden="true" />, roles: <ShieldIcon aria-hidden="true" />, permissions: <KeyRoundIcon aria-hidden="true" /> }

type Dialog =
  | { kind: "assign"; user: { id: string; name: string }; assignments: UserAssignment[]; hasLecturerRecord: boolean }
  | { kind: "revoke"; userId: string; userName: string; assignment: UserAssignment }
  | { kind: "disable"; user: { id: string; name: string } }
  | { kind: "enable"; user: { id: string; name: string } }
  | { kind: "mfa"; user: { id: string; name: string } }
  | { kind: "role-create" }
  | { kind: "role-edit"; role: RoleRow }
  | { kind: "role-delete"; role: RoleRow }

const statusOptions = [{ value: ALL, label: "Any status" }, ...Object.entries(statusLabels).map(([value, label]) => ({ value, label }))]
const kindOptions = [{ value: ALL, label: "Any kind" }, ...Object.entries(kindLabels).map(([value, label]) => ({ value, label }))]
const errorMessage = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

/**
 * Users & Roles: the users register with each user's roles, the roles with their permissions (custom roles can be added, changed and deleted), and the
 * permission catalogue. Everything here needs an all-branches `roles.manage`. Creating a staff login is not on this screen.
 */
export function UsersRolesDirectory() {
  const [tab, setTab] = useState<Tab>("users")
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState(ALL)
  const [kind, setKind] = useState(ALL)
  const [page, setPage] = useState(0)
  // The open user is a copy of the row it was opened from, so a refresh that moves or drops the row does not close the sheet under the reader.
  const [selected, setSelected] = useState<UserRow | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const timeZone = useOrganization().data?.timezone ?? null

  // Wait for a pause in typing before asking the server.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const me = useSignedInPerson()
  const roles = useRoles()
  const permissions = usePermissions()
  const query = useUsers({ page, search, status, kind })

  // Rows of another page or filter are never shown while the right ones load.
  const settled = query.data !== undefined && !query.isPlaceholderData
  const rows = settled ? query.data!.users : null
  const total = settled ? query.data!.total : 0
  const totalPages = pageCount(total, USER_PAGE_SIZE)
  const currentPage = Math.min(page, totalPages - 1) + 1

  // A page past the end (a filter narrowed the list) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total, USER_PAGE_SIZE)) setPage(clampPage(page, total, USER_PAGE_SIZE))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({ currentPage, totalPages, paginationItemsToDisplay: 5 })
  const anyFilter = hasActiveFilters({ search, status, kind })
  const listError = query.error ? errorMessage(query.error, "Could not load the users.") : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total, USER_PAGE_SIZE) : null
  const at = (iso: string | null) => (iso ? formatInstant(iso, timeZone) : "Never")
  const permissionRows = permissions.data ?? []
  const roleRows = roles.data ?? []

  function clearFilters() {
    setInput("")
    setSearch("")
    setStatus(ALL)
    setKind(ALL)
    setPage(0)
  }

  function onTabKey(event: KeyboardEvent) {
    const i = tabOrder.indexOf(tab)
    const next = event.key === "ArrowRight" ? (i + 1) % tabOrder.length : event.key === "ArrowLeft" ? (i - 1 + tabOrder.length) % tabOrder.length : null
    if (next === null) return
    event.preventDefault()
    setTab(tabOrder[next]!)
    document.getElementById(`ur-tab-${tabOrder[next]}`)?.focus()
  }

  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null)
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Users &amp; roles</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Who can sign in, what each person may do, and the roles that decide it. Every change here is recorded in the audit trail and takes effect at once.
          </p>
        </div>

        {notice ? (
          <div role="status" className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm">
            <div className="flex items-start gap-2">
              <InfoIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>{notice}</span>
            </div>
            <Button variant="ghost" size="icon-xs" onClick={() => setNotice(null)} aria-label="Dismiss notice">
              <XIcon />
            </Button>
          </div>
        ) : null}

        <div role="tablist" aria-label="Users and roles sections" onKeyDown={onTabKey} className="inline-flex w-fit flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1">
          {tabOrder.map((t) => (
            <TabButton key={t} id={`ur-tab-${t}`} active={tab === t} icon={tabIcons[t]} label={tabLabels[t]} onClick={() => setTab(t)} />
          ))}
        </div>

        <div id="ur-panel" role="tabpanel" aria-labelledby={`ur-tab-${tab}`} tabIndex={0} className="flex flex-col gap-4 focus-visible:outline-none">
          {tab === "users" ? (
            <Card className="gap-0 py-0">
              <CardHeader className="flex flex-col gap-3 border-b px-4 py-4 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <CardTitle>Users</CardTitle>
                    <CardDescription>Every login: staff, lecturers, students and guardians.</CardDescription>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => void query.refetch()} disabled={busy}>
                    <RefreshCwIcon data-icon="inline-start" className={busy ? "animate-spin" : undefined} />
                    {busy ? "Refreshing" : "Refresh"}
                  </Button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="relative">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Name, email, username or phone" aria-label="Search users" maxLength={100} className="pl-8" />
                  </div>
                  <FilterSelect label="Filter by status" value={status} options={statusOptions} onChange={(v) => { setStatus(v); setPage(0) }} />
                  <FilterSelect label="Filter by kind" value={kind} options={kindOptions} onChange={(v) => { setKind(v); setPage(0) }} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">{settled ? `${total} ${total === 1 ? "user matches" : "users match"} the current filters.` : listError ? "The users could not be loaded." : "Loading users…"}</p>
                  <Button variant="outline" size="sm" onClick={clearFilters} disabled={!anyFilter && input.length === 0}>
                    Reset
                  </Button>
                </div>
              </CardHeader>

              {listError ? (
                <div role="alert" className="flex items-center gap-3 border-b px-4 py-3 text-sm text-destructive sm:px-6">
                  <p>{listError}</p>
                  <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                    Try again
                  </Button>
                </div>
              ) : null}

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">User</TableHead>
                    <TableHead className="text-muted-foreground">Kind</TableHead>
                    <TableHead className="text-muted-foreground">Roles</TableHead>
                    <TableHead className="text-muted-foreground">Last signed in</TableHead>
                    <TableHead className="text-muted-foreground">Status</TableHead>
                    <TableHead className="w-24 pr-4 text-right sm:pr-6">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody aria-busy={busy}>
                  {!settled && !listError ? (
                    <UsersTableSkeleton />
                  ) : rows && rows.length > 0 ? (
                    rows.map((u) => (
                      <TableRow key={u.id}>
                        <TableCell className="py-3 pl-4 sm:pl-6">
                          <button type="button" onClick={() => setSelected(u)} className="flex flex-col text-left focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                            <span className="font-medium text-card-foreground hover:underline">{u.name || "Unnamed user"}</span>
                            <span className="text-xs text-muted-foreground">{u.email ?? u.username ?? u.phone ?? "No contact details"}</span>
                          </button>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {u.kinds.length === 0 ? <span className="text-sm text-muted-foreground">–</span> : u.kinds.map((k) => <Badge key={k} variant="outline">{kindLabels[k]}</Badge>)}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{roleCountText(u.roleCount)}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{at(u.lastLoginAt)}</TableCell>
                        <TableCell>
                          <Badge variant={u.status === "active" ? "secondary" : "destructive"}>{statusLabels[u.status]}</Badge>
                        </TableCell>
                        <TableCell className="pr-4 text-right sm:pr-6">
                          <Button variant="ghost" size="sm" onClick={() => setSelected(u)} aria-label={`Manage ${u.name || "this user"}`}>
                            Manage
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={6} className="h-64 text-center">
                        <div className="flex flex-col items-center gap-3">
                          <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                            {listError ? <TriangleAlertIcon className="size-5" aria-hidden="true" /> : <UsersIcon className="size-5" aria-hidden="true" />}
                          </div>
                          <div className="flex flex-col gap-1">
                            <p className="text-sm font-medium">{listError ? "The users could not be loaded" : "No users"}</p>
                            <p className="text-sm text-muted-foreground">{listError ? "Use Try again above once the problem is fixed." : anyFilter ? "Try different filters." : "No user has been added yet."}</p>
                          </div>
                          {anyFilter && !listError ? (
                            <Button variant="outline" size="sm" onClick={clearFilters}>
                              Clear filters
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-6">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {listError ? (
                "The users could not be loaded"
              ) : range ? (
                <>
                  Showing <span className="tabular-nums">{range.from}–{range.to}</span> of <span className="tabular-nums">{range.total}</span> users
                </>
              ) : (
                "No users to show"
              )}
            </p>

            <Pagination className="mx-0 w-auto justify-start sm:justify-end">
              <PaginationContent>
                <PaginationItem>
                  <Button variant="ghost" size="sm" onClick={() => setPage(Math.max(0, currentPage - 2))} disabled={currentPage === 1 || busy} aria-label="Go to previous page">
                    <ChevronLeftIcon aria-hidden="true" />
                    Previous
                  </Button>
                </PaginationItem>
                {showLeftEllipsis ? (
                  <PaginationItem>
                    <PaginationEllipsis />
                  </PaginationItem>
                ) : null}
                {pages.map((pageNumber) => {
                  const isActive = pageNumber === currentPage
                  return (
                    <PaginationItem key={pageNumber}>
                      <Button variant={isActive ? "outline" : "ghost"} size="icon-sm" onClick={() => setPage(pageNumber - 1)} disabled={busy} aria-current={isActive ? "page" : undefined} aria-label={`Go to page ${pageNumber}`} className="tabular-nums">
                        {pageNumber}
                      </Button>
                    </PaginationItem>
                  )
                })}
                {showRightEllipsis ? (
                  <PaginationItem>
                    <PaginationEllipsis />
                  </PaginationItem>
                ) : null}
                <PaginationItem>
                  <Button variant="ghost" size="sm" onClick={() => setPage(currentPage)} disabled={currentPage === totalPages || busy} aria-label="Go to next page">
                    Next
                    <ChevronRightIcon aria-hidden="true" />
                  </Button>
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          </div>
            </Card>
          ) : null}

          {tab === "roles" ? (
            <RolesPanel
              roles={roleRows}
              loading={roles.isPending}
              error={roles.error ? errorMessage(roles.error, "Could not load the roles.") : null}
              onRetry={() => void roles.refetch()}
              onCreate={() => setDialog({ kind: "role-create" })}
              onEdit={(role) => setDialog({ kind: "role-edit", role })}
              onDelete={(role) => setDialog({ kind: "role-delete", role })}
            />
          ) : null}

          {tab === "permissions" ? (
            <PermissionsPanel
              permissions={permissionRows}
              loading={permissions.isPending}
              error={permissions.error ? errorMessage(permissions.error, "Could not load the permissions.") : null}
              onRetry={() => void permissions.refetch()}
            />
          ) : null}
        </div>
      </div>

      <UserDetailSheet
        row={selected}
        me={me}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        onAssign={(d: UserDetail) => {
          setSelected(null)
          setDialog({ kind: "assign", user: { id: d.user.id, name: d.user.name }, assignments: d.assignments, hasLecturerRecord: d.profiles.some((p) => p.kind === "lecturer") })
        }}
        onRevoke={(d: UserDetail, assignment) => {
          setSelected(null)
          setDialog({ kind: "revoke", userId: d.user.id, userName: d.user.name, assignment })
        }}
        onDisable={(user) => {
          setSelected(null)
          setDialog({ kind: "disable", user })
        }}
        onEnable={(user) => {
          setSelected(null)
          setDialog({ kind: "enable", user })
        }}
        onResetMfa={(user) => {
          setSelected(null)
          setDialog({ kind: "mfa", user })
        }}
      />

      <AssignRoleDialog
        user={dialog?.kind === "assign" ? dialog.user : null}
        roles={roleRows}
        assignments={dialog?.kind === "assign" ? dialog.assignments : []}
        hasLecturerRecord={dialog?.kind === "assign" ? dialog.hasLecturerRecord : false}
        open={dialog?.kind === "assign"}
        onOpenChange={closeDialog}
        onDone={setNotice}
      />
      <RevokeRoleDialog
        userId={dialog?.kind === "revoke" ? dialog.userId : ""}
        userName={dialog?.kind === "revoke" ? dialog.userName : ""}
        assignment={dialog?.kind === "revoke" ? dialog.assignment : null}
        open={dialog?.kind === "revoke"}
        onOpenChange={closeDialog}
        onDone={setNotice}
      />
      <DisableUserDialog user={dialog?.kind === "disable" ? dialog.user : null} open={dialog?.kind === "disable"} onOpenChange={closeDialog} onDone={setNotice} />
      <EnableUserDialog user={dialog?.kind === "enable" ? dialog.user : null} open={dialog?.kind === "enable"} onOpenChange={closeDialog} onDone={setNotice} />
      <ResetMfaDialog user={dialog?.kind === "mfa" ? dialog.user : null} open={dialog?.kind === "mfa"} onOpenChange={closeDialog} onDone={setNotice} />
      <RoleEditorDialog
        mode={dialog?.kind === "role-edit" ? "edit" : "create"}
        role={dialog?.kind === "role-edit" ? dialog.role : null}
        roles={roleRows}
        permissions={permissionRows}
        open={dialog?.kind === "role-create" || dialog?.kind === "role-edit"}
        onOpenChange={closeDialog}
        onDone={setNotice}
      />
      <DeleteRoleDialog role={dialog?.kind === "role-delete" ? dialog.role : null} open={dialog?.kind === "role-delete"} onOpenChange={closeDialog} onDone={setNotice} />
    </main>
  )
}

function RolesPanel({
  roles,
  loading,
  error,
  onRetry,
  onCreate,
  onEdit,
  onDelete,
}: {
  roles: RoleRow[]
  loading: boolean
  error: string | null
  onRetry: () => void
  onCreate: () => void
  onEdit: (role: RoleRow) => void
  onDelete: (role: RoleRow) => void
}) {
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
        <div className="flex flex-col gap-1">
          <CardTitle>Roles</CardTitle>
          <CardDescription>Built-in roles are fixed. Add a custom role for a job of your own, then give it to staff.</CardDescription>
        </div>
        <Button size="sm" onClick={onCreate}>
          <PlusIcon data-icon="inline-start" />
          Add role
        </Button>
      </CardHeader>
      {error ? (
        <div role="alert" className="flex items-center gap-3 px-4 py-3 text-sm text-destructive sm:px-6">
          <p>{error}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : loading ? (
        <div role="status" className="flex flex-col gap-3 p-6">
          <span className="sr-only">Loading roles…</span>
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : (
        <ul className="divide-y">
          {roles.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 px-4 py-4 sm:px-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    <Badge variant={r.isSystem ? "secondary" : "outline"}>{r.isSystem ? "Built-in" : "Custom"}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">{r.description || "No description."}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.permissionCodes.length} {r.permissionCodes.length === 1 ? "permission" : "permissions"} · {holdersText(r.holders)}
                  </p>
                </div>
                {!r.isSystem ? (
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="sm" onClick={() => onEdit(r)}>
                      <PencilIcon data-icon="inline-start" />
                      Edit
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => onDelete(r)} aria-label={`Delete the role ${r.name}`}>
                      <Trash2Icon />
                    </Button>
                  </div>
                ) : null}
              </div>
              <details className="text-sm">
                <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">Show permissions</summary>
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {r.permissionCodes.map((c) => (
                    <Badge key={c} variant="outline" className="font-mono text-xs">
                      {c}
                    </Badge>
                  ))}
                </div>
              </details>
            </li>
          ))}
          {roles.length === 0 ? <li className="px-6 py-10 text-center text-sm text-muted-foreground">No roles yet.</li> : null}
        </ul>
      )}
    </Card>
  )
}

function PermissionsPanel({ permissions, loading, error, onRetry }: { permissions: { code: string; description: string | null; roles: string[] }[]; loading: boolean; error: string | null; onRetry: () => void }) {
  const [input, setInput] = useState("")
  const needle = input.trim().toLowerCase()
  const groups = useMemo(
    () => groupPermissions(permissions.filter((p) => !needle || p.code.toLowerCase().includes(needle) || (p.description ?? "").toLowerCase().includes(needle))),
    [permissions, needle]
  )
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="flex flex-col gap-3 border-b px-4 py-4 sm:px-6">
        <div className="flex flex-col gap-1">
          <CardTitle>Permissions</CardTitle>
          <CardDescription>Everything a role can allow, and which roles allow it. Permissions are fixed by the system; roles choose among them.</CardDescription>
        </div>
        <div className="relative max-w-sm">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Search permissions" aria-label="Search permissions" maxLength={100} className="pl-8" />
        </div>
      </CardHeader>
      {error ? (
        <div role="alert" className="flex items-center gap-3 px-4 py-3 text-sm text-destructive sm:px-6">
          <p>{error}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : loading ? (
        <div role="status" className="flex flex-col gap-3 p-6">
          <span className="sr-only">Loading permissions…</span>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : groups.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">{needle ? "No permission matches the search." : "No permissions are defined."}</p>
      ) : (
        <div className="flex flex-col divide-y">
          {groups.map((g) => (
            <section key={g.area} aria-label={g.label} className="px-4 py-4 sm:px-6">
              <h3 className="pb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{g.label}</h3>
              <ul className="flex flex-col divide-y rounded-lg border">
                {g.permissions.map((p) => (
                  <li key={p.code} className="flex flex-col gap-1.5 px-3 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <div className="flex min-w-0 flex-col">
                      <span className="font-mono text-xs">{p.code}</span>
                      {p.description ? <span className="text-sm text-muted-foreground">{p.description}</span> : null}
                    </div>
                    <div className="flex flex-wrap gap-1 sm:max-w-xs sm:justify-end">
                      {p.roles.length === 0 ? <span className="text-xs text-muted-foreground">No role</span> : p.roles.map((r) => <Badge key={r} variant="secondary">{r}</Badge>)}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Card>
  )
}

function TabButton({ id, active, icon, label, onClick }: { id: string; active: boolean; icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      id={id}
      type="button"
      role="tab"
      aria-selected={active}
      aria-controls="ur-panel"
      tabIndex={active ? 0 : -1}
      onClick={onClick}
      className={
        active
          ? "inline-flex items-center gap-1.5 rounded-md bg-background px-3 py-1.5 text-sm font-medium text-foreground shadow-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&>svg]:size-4"
          : "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&>svg]:size-4"
      }
    >
      {icon}
      {label}
    </button>
  )
}

function FilterSelect({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }) {
  return (
    <Select items={options} value={value} onValueChange={(v) => onChange(v ?? ALL)}>
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function UsersTableSkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6"><Skeleton className="h-3.5 w-44" /></TableCell>
          <TableCell><Skeleton className="h-5 w-16 rounded-full" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-14" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-28" /></TableCell>
          <TableCell><Skeleton className="h-5 w-16 rounded-full" /></TableCell>
          <TableCell className="pr-4 sm:pr-6"><Skeleton className="ml-auto h-7 w-16 rounded-md" /></TableCell>
        </TableRow>
      ))}
    </>
  )
}
