"use client"

import { BillingScreen } from "@/components/billing/billing-screen"
import { ChildPicker } from "@/components/billing/child-picker"
import { PortalPageHeader } from "@/components/portal-page-header"

export function ParentBilling() {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader title="Invoices and payments" description="Your children’s fees and payments, and sending a bank transfer for checking." />
      <ChildPicker>
        {(childId) => (
          <BillingScreen base={`/parent/children/${childId}`} uploadBase="/parent" receiptHref={(id) => `/receipt?id=${id}&child=${childId}`} />
        )}
      </ChildPicker>
    </main>
  )
}
