"use client"

import { ChildPicker } from "@/components/billing/child-picker"
import { ReceiptList } from "@/components/billing/receipt-list"
import { PortalPageHeader } from "@/components/portal-page-header"

export function ParentReceipts() {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader title="Receipts" description="Receipts for your children’s verified payments, to view, print or save." />
      <ChildPicker>
        {(childId) => <ReceiptList base={`/parent/children/${childId}`} receiptHref={(id) => `/receipt?id=${id}&child=${childId}`} />}
      </ChildPicker>
    </main>
  )
}
