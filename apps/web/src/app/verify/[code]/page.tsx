import { ReceiptCheck } from "@/components/receipt-check"

export default async function VerifyCodePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  return <ReceiptCheck key={code} code={code} />
}
