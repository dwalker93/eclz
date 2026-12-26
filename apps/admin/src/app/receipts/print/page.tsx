import { ReceiptPrint } from "@/components/receipts/receipt-print"
import { printSource } from "@/hooks/receipts/receipt-view"

export const metadata = {
  title: "Print receipt",
}

export default async function ReceiptPrintPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[]; payment?: string | string[] }>
}) {
  return <ReceiptPrint path={printSource(await searchParams)} />
}
