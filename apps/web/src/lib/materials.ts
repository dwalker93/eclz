export type Kind = "recording" | "file" | "physical_book"
export type Item = { contentId: string; title: string; kind: Kind; via: "purchase" | "course" | "free_registered"; description: string | null }
export type Offer = { contentId: string; title: string; kind: Kind; price: string; description: string | null; branches: { id: string; name: string }[] }
export type Order = { id: string; contentId: string; title: string; kind: Kind; price: string; status: "pending" | "paid"; handedOverAt: string | null; cancellable: boolean }
export type Library = {
  available: Item[]
  courses: { id: string; name: string; items: { contentId: string; section: string | null }[] }[]
  store: Offer[]
  orders: Order[]
}

export const kindText: Record<Kind, string> = { recording: "Recording", file: "File", physical_book: "Book" }

export function orderText(o: Order): string {
  if (o.status === "pending") return "Waiting for payment"
  return o.handedOverAt ? "Collected" : "Paid, awaiting collection"
}

/** Items that sit under no course: free for the student's branch, or bought. */
export function ungrouped(library: Library): Item[] {
  const grouped = new Set(library.courses.flatMap((c) => c.items.map((i) => i.contentId)))
  return library.available.filter((a) => !grouped.has(a.contentId))
}
