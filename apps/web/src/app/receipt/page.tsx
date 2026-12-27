import type { Metadata } from "next"

import { ReceiptSheet } from "@/components/billing/receipt-sheet"

export const metadata: Metadata = {
  title: "Receipt",
}

const UUID = /^[0-9a-f-]{36}$/i

/** A page of its own, outside the portal's menus, so that printing gives the receipt and nothing else. */
export default async function ReceiptPage({ searchParams }: { searchParams: Promise<{ id?: string; child?: string }> }) {
  const { id, child } = await searchParams
  const ok = (v?: string): v is string => !!v && UUID.test(v)
  const path = !ok(id) || (child !== undefined && !ok(child)) ? null : child ? `/parent/children/${child}/receipts/${id}` : `/student/receipts/${id}`
  return <ReceiptSheet path={path} />
}
