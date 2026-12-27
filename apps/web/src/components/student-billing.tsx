"use client"

import { BillingScreen } from "@/components/billing/billing-screen"
import { PortalPageHeader } from "@/components/portal-page-header"

export function StudentBilling() {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader title="Invoices and payments" description="What you owe, what you have paid, and sending a bank transfer for checking." />
      <BillingScreen base="/student" uploadBase="/student" receiptHref={(id) => `/receipt?id=${id}`} />
    </main>
  )
}
