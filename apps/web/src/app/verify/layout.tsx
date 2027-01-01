import type { Metadata } from "next"

// The address holds the code: keep it out of search results and out of the referrer of anything followed from here.
export const metadata: Metadata = {
  title: "Check a receipt",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}

export default function VerifyLayout({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-6 p-4 py-10">{children}</main>
}
