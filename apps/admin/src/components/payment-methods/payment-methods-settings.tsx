"use client"

import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Switch } from "@workspace/ui/components/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { EyeIcon, EyeOffIcon, PencilIcon, PlusIcon } from "lucide-react"

import { BankAccountDialog } from "@/components/payment-methods/bank-account-dialog"
import { MethodEditDialog } from "@/components/payment-methods/method-edit-dialog"
import { SwitchConfirmDialog, type SwitchRequest } from "@/components/payment-methods/switch-confirm-dialog"
import { RefreshFailedNotice } from "@/components/refresh-failed-notice"
import type { BankAccountRow, PaymentMethodRow } from "@/hooks/payment-settings/types"
import { usePaymentSettings } from "@/hooks/payment-settings/use-payment-settings"
import { api } from "@/lib/api-client"
import { createRequestGate } from "@/lib/request-gate"

const descriptions = {
  cash: "Taken at the front desk and verified at once.",
  bank_transfer: "Paid into a branch bank account, then verified by staff.",
}

const methodSwitch = (method: PaymentMethodRow): SwitchRequest => ({
  path: `/admin/payment-methods/${method.id}`,
  isActive: !method.isActive,
  title: `${method.isActive ? "Switch off" : "Switch on"} ${method.label}?`,
  description: method.isActive
    ? method.type === "cash"
      ? "Staff will not be able to record cash payments until it is on again. Past payments and receipts stay as they are."
      : "New bank transfers will be refused until it is on again. Past payments and receipts stay as they are."
    : "Payments of this kind will be accepted again.",
  action: method.isActive ? "Switch off" : "Switch on",
  done: `${method.label} is ${method.isActive ? "off" : "on"}.`,
})

const accountSwitch = (account: BankAccountRow): SwitchRequest => ({
  path: `/admin/bank-accounts/${account.id}`,
  isActive: !account.isActive,
  title: `${account.isActive ? "Deactivate" : "Activate"} the ${account.bankName} account ending ${account.accountEnd}?`,
  description: account.isActive ? "No new payment can be made into it. Past payments keep it." : "It can be paid into again.",
  action: account.isActive ? "Deactivate" : "Activate",
  done: `${account.bankName} account ${account.isActive ? "deactivated" : "activated"}.`,
})

export function PaymentMethodsSettings() {
  const query = usePaymentSettings()
  const data = query.data
  const [notice, setNotice] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<PaymentMethodRow | null>(null)
  const [asking, setAsking] = useState<SwitchRequest | null>(null)
  const [editing, setEditing] = useState<{ account: BankAccountRow | null } | null>(null)
  // Full numbers are read one at a time, when asked for, and kept only while the page is open.
  const [numbers, setNumbers] = useState<Record<string, string>>({})

  // So that a slow answer cannot show a number again after it was hidden or the page was saved.
  const [reveals] = useState(createRequestGate)

  function saved(message: string) {
    reveals.clear()
    setRenaming(null)
    setAsking(null)
    setEditing(null)
    setNumbers({})
    setNotice(message)
  }

  async function toggleNumber(id: string) {
    if (numbers[id]) {
      reveals.cancel(id)
      return setNumbers(({ [id]: _hidden, ...rest }) => rest)
    }
    const request = reveals.begin(id)
    if (request === null) return
    try {
      const { accountNumber } = await api<{ accountNumber: string }>(`/admin/bank-accounts/${id}/number`)
      if (reveals.take(id, request)) setNumbers((previous) => ({ ...previous, [id]: accountNumber }))
    } catch (e) {
      if (reveals.take(id, request)) setNotice(e instanceof Error ? e.message : "Could not read the account number.")
    }
  }

  const canAdd = (data?.branches.length ?? 0) > 0

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Payment Methods</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">How the institute takes money, and the bank accounts of each branch.</p>
          </div>
          {canAdd ? (
            <Button onClick={() => setEditing({ account: null })}>
              <PlusIcon data-icon="inline-start" />
              Add bank account
            </Button>
          ) : null}
        </div>

        {notice ? (
          <p role="status" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
            {notice}
          </p>
        ) : null}

        {!data ? (
          query.error ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
              <span>{query.error.message}</span>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
                Try again
              </Button>
            </div>
          ) : (
            <div role="status" aria-label="Loading payment methods" className="flex flex-col gap-3">
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-48 w-full" />
            </div>
          )
        ) : (
          <>
            {query.error ? <RefreshFailedNotice what="payment methods" message={query.error.message} retrying={query.isFetching} onRetry={() => void query.refetch()} /> : null}

            <Card className="gap-0 py-0">
              <CardHeader className="border-b px-4 py-4 sm:px-6">
                <CardTitle>Methods</CardTitle>
                <CardDescription>{data.canManageMethods ? "These apply to every branch." : "These apply to every branch. You do not have permission to change them."}</CardDescription>
              </CardHeader>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4 sm:pl-6">Method</TableHead>
                    {data.canManageMethods ? <TableHead>Payments</TableHead> : null}
                    <TableHead className="pr-4 sm:pr-6">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.methods.map((method) => (
                    <TableRow key={method.id}>
                      <TableCell className="py-3 pl-4 sm:pl-6">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{method.label}</span>
                          {data.canManageMethods ? (
                            <Button variant="ghost" size="icon-xs" onClick={() => setRenaming(method)} aria-label={`Rename ${method.label}`}>
                              <PencilIcon />
                            </Button>
                          ) : null}
                        </div>
                        <p className="max-w-md text-xs whitespace-normal text-muted-foreground">{descriptions[method.type]}</p>
                      </TableCell>
                      {data.canManageMethods ? <TableCell className="tabular-nums">{method.paymentCount}</TableCell> : null}
                      <TableCell className="pr-4 sm:pr-6">
                        <div className="flex items-center gap-2">
                          {data.canManageMethods ? (
                            <Switch checked={method.isActive} onCheckedChange={() => setAsking(methodSwitch(method))} aria-label={`${method.label} is on`} />
                          ) : null}
                          <span className="text-sm text-muted-foreground">{method.isActive ? "On" : "Off"}</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>

            <Card className="gap-0 py-0">
              <CardHeader className="border-b px-4 py-4 sm:px-6">
                <CardTitle>Bank accounts</CardTitle>
                <CardDescription>The accounts of the branches you manage.</CardDescription>
              </CardHeader>
              {data.accounts.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-6">
                  {canAdd ? "No bank accounts yet." : "You do not have permission to manage bank accounts."}
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4 sm:pl-6">Bank</TableHead>
                      <TableHead>Branch</TableHead>
                      <TableHead>Account name</TableHead>
                      <TableHead>Account number</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="pr-4 text-right sm:pr-6">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.accounts.map((account) => (
                      <TableRow key={account.id}>
                        <TableCell className="py-3 pl-4 sm:pl-6">
                          <div className="font-medium">{account.bankName}</div>
                          {account.bankBranchName ? <div className="text-xs text-muted-foreground">{account.bankBranchName}</div> : null}
                        </TableCell>
                        <TableCell>{account.branchName}</TableCell>
                        <TableCell>{account.accountName}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm">{numbers[account.id] ?? `•••• ${account.accountEnd}`}</span>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => void toggleNumber(account.id)}
                              aria-label={`${numbers[account.id] ? "Hide" : "Show"} the number of the ${account.bankName} account ending ${account.accountEnd}`}
                            >
                              {numbers[account.id] ? <EyeOffIcon /> : <EyeIcon />}
                            </Button>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="rounded-full">
                            {account.isActive ? "Active" : "Inactive"}
                          </Badge>
                        </TableCell>
                        <TableCell className="pr-4 text-right sm:pr-6">
                          <div className="flex justify-end gap-2">
                            <Button variant="outline" size="sm" onClick={() => setEditing({ account })}>
                              Edit
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => setAsking(accountSwitch(account))}>
                              {account.isActive ? "Deactivate" : "Activate"}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Card>
          </>
        )}
      </div>

      {renaming ? <MethodEditDialog method={renaming} onClose={() => setRenaming(null)} onSaved={saved} /> : null}
      {asking ? <SwitchConfirmDialog request={asking} onClose={() => setAsking(null)} onSaved={saved} /> : null}
      {editing && data ? <BankAccountDialog account={editing.account} branches={data.branches} onClose={() => setEditing(null)} onSaved={saved} /> : null}
    </main>
  )
}
