"use client"

import Link from "next/link"
import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"

import { LoadState } from "@/components/billing/billing-screen"
import { Empty, selectClass } from "@/components/school/shared"
import { api, ApiError } from "@/lib/api-client"
import { money } from "@/lib/billing"
import { kindText, orderText, ungrouped, type Item, type Library, type Offer, type Order } from "@/lib/materials"
import { useLoad } from "@/lib/use-load"

const said = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.")

export function MaterialsScreen({ base }: { base: string }) {
  const { data, error, reload } = useLoad<Library>(`${base}/materials`)
  // The page stays up while it is read again after buying or cancelling.
  const [seen, setSeen] = useState<Library>()
  if (data && data !== seen) setSeen(data)
  const library = data ?? seen
  if (!library) return <LoadState error={error} onRetry={reload} />

  const byId = new Map(library.available.map((a) => [a.contentId, a]))
  const others = ungrouped(library)

  return (
    <div className="flex flex-col gap-6">
      {data === undefined && error ? <LoadState error={error} onRetry={reload} /> : null}
      {library.orders.length > 0 ? (
        <Section id="orders" title="My orders">
          <ul className="flex flex-col gap-3">
            {library.orders.map((o) => (
              <OrderLine key={o.id} base={base} order={o} onChanged={reload} />
            ))}
          </ul>
        </Section>
      ) : null}
      <Section id="mine" title="Your materials">
        {library.available.length === 0 ? <Empty text="There is nothing to open yet." /> : null}
        {library.courses.map((c) => (
          <Card key={c.id}>
            <CardHeader>
              <CardTitle>{c.name}</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col divide-y">
                {c.items.map((i, n) => (
                  <li key={i.contentId} className="py-3 first:pt-0 last:pb-0">
                    {i.section && i.section !== c.items[n - 1]?.section ? <h3 className="mb-2 text-xs font-semibold text-muted-foreground uppercase">{i.section}</h3> : null}
                    <Openable base={base} item={byId.get(i.contentId)!} />
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
        {others.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Free and bought</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col divide-y">
                {others.map((i) => (
                  <li key={i.contentId} className="py-3 first:pt-0 last:pb-0">
                    <Openable base={base} item={i} />
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : null}
      </Section>
      {library.store.length > 0 ? (
        <Section id="store" title="For sale">
          <div className="grid gap-4 md:grid-cols-2">
            {library.store.map((s) => (
              <OfferCard key={s.contentId} base={base} offer={s} onChanged={reload} />
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  )
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  )
}

/** A recording or file. The address is asked for only when it is opened, and is not kept. */
function Openable({ base, item }: { base: string; item: Item }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Shown when the browser would not open a new tab by itself.
  const [link, setLink] = useState<string | null>(null)

  async function open() {
    setBusy(true)
    setError(null)
    // Opened before the request: a tab opened after waiting is blocked as a pop-up.
    const tab = window.open("", "_blank")
    if (tab) tab.opener = null
    try {
      const url =
        item.kind === "recording"
          ? (await api<{ externalUrl: string }>(`${base}/content/${item.contentId}`)).externalUrl
          : (await api<{ url: string }>(`${base}/content/${item.contentId}/file`)).url
      if (tab) tab.location.replace(url)
      setLink(tab ? null : url)
    } catch (e) {
      tab?.close()
      setError(said(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-sm font-medium break-words">{item.title}</p>
        <p className="text-sm text-muted-foreground">{[kindText[item.kind], item.description].filter(Boolean).join(" · ")}</p>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {link ? (
          <a href={link} target="_blank" rel="noopener noreferrer" className="text-sm font-medium underline underline-offset-4">
            Open in a new tab
          </a>
        ) : null}
        {/* Stays beside the link: a file's address lasts only a few minutes. */}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void open()} aria-label={`${link ? "Get a new link for" : item.kind === "recording" ? "Watch" : "Open"} ${item.title}`}>
          {busy ? "Opening…" : link ? "Get a new link" : item.kind === "recording" ? "Watch" : "Open"}
        </Button>
      </div>
    </div>
  )
}

function OfferCard({ base, offer, onChanged }: { base: string; offer: Offer; onChanged: () => void }) {
  const [asking, setAsking] = useState(false)
  const [branchId, setBranchId] = useState(offer.branches[0]!.id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function buy() {
    setBusy(true)
    setError(null)
    try {
      await api(`${base}/content/${offer.contentId}/purchase`, { method: "POST", body: { branchId } })
      setAsking(false)
    } catch (e) {
      setError(said(e))
    } finally {
      setBusy(false)
      onChanged()
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <CardTitle className="break-words">{offer.title}</CardTitle>
        <Badge variant="secondary">{kindText[offer.kind]}</Badge>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-2 text-sm">
        {offer.description ? <p className="text-muted-foreground">{offer.description}</p> : null}
        <p className="font-semibold tabular-nums">{money(offer.price)}</p>
        {asking ? (
          <div className="flex flex-col items-start gap-2 rounded-md border p-3">
            <p>
              This adds an invoice for {money(offer.price)}. {offer.kind === "physical_book" ? "Collect the book once it is paid." : "It opens once the invoice is paid."}
            </p>
            {offer.branches.length > 1 ? (
              <label className="flex items-center gap-2">
                Branch
                <select className={selectClass} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                  {offer.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className="flex gap-2">
              <Button size="sm" disabled={busy} onClick={() => void buy()}>
                {busy ? "Ordering…" : "Place order"}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(false)}>
                Not now
              </Button>
            </div>
          </div>
        ) : (
          <Button size="sm" onClick={() => setAsking(true)} aria-label={`Buy ${offer.title}`}>
            Buy
          </Button>
        )}
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}

function OrderLine({ base, order, onChanged }: { base: string; order: Order; onChanged: () => void }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function cancel() {
    setBusy(true)
    setError(null)
    try {
      await api(`${base}/purchases/${order.id}/cancel`, { method: "POST" })
    } catch (e) {
      setError(said(e))
    } finally {
      setBusy(false)
      setAsking(false)
      onChanged()
    }
  }

  return (
    <li className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium break-words">{order.title}</p>
          <p className="text-muted-foreground">
            {kindText[order.kind]} · {money(order.price)} · {orderText(order)}
          </p>
        </div>
        {order.status === "pending" ? (
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/portal/student/billing" className="font-medium underline underline-offset-4">
              Pay
            </Link>
            {order.cancellable && !asking ? (
              <Button size="sm" variant="outline" onClick={() => setAsking(true)} aria-label={`Cancel the order for ${order.title}`}>
                Cancel order
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {asking ? (
        <div className="flex flex-col items-start gap-2 rounded-md border p-3">
          <p>Cancel this order and its invoice? If you have already sent money for it, keep the order and wait for the office.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => void cancel()}>
              {busy ? "Cancelling…" : "Yes, cancel it"}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  )
}
