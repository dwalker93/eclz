import { describe, expect, test } from "bun:test"
import { QueryClient, QueryObserver } from "@tanstack/react-query"

import { readSinceOpened } from "./detail-read"

/** A sheet that is mounted but closed, then opened on an id whose detail is already cached: what the sheets do. */
function sheet(fetch: () => Promise<string>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
  client.setQueryData(["detail", "a"], "kept from before")
  const options = (id: string | null) => ({ queryKey: ["detail", id ?? ""], queryFn: fetch, enabled: id !== null, staleTime: 0 })
  const observer = new QueryObserver(client, options(null))
  const stop = observer.subscribe(() => {})
  return { observer, client, open: (id: string | null) => observer.setOptions(options(id)), stop }
}

const settle = () => new Promise((r) => setTimeout(r, 5))

describe("readSinceOpened", () => {
  test("a cached copy is not used until it has been read again", async () => {
    let answer!: (v: string) => void
    const s = sheet(() => new Promise<string>((r) => (answer = r)))
    s.open("a")
    expect(s.observer.getCurrentResult().data).toBe("kept from before")
    expect(readSinceOpened(s.observer.getCurrentResult())).toBeUndefined()
    answer("fresh")
    await settle()
    expect(readSinceOpened(s.observer.getCurrentResult())).toBe("fresh")
    s.stop()
  })

  test("a failed read leaves the cached copy out", async () => {
    const s = sheet(() => Promise.reject(new Error("no")))
    s.open("a")
    await settle()
    const r = s.observer.getCurrentResult()
    expect([r.isError, r.data]).toEqual([true, "kept from before"])
    expect(readSinceOpened(r)).toBeUndefined()
    s.stop()
  })

  test("a background refetch keeps what was read on screen; reopening does not", async () => {
    let calls = 0
    let answer!: (v: string) => void
    const s = sheet(() => (++calls === 1 ? Promise.resolve("first") : new Promise<string>((r) => (answer = r))))
    s.open("a")
    await settle()
    void s.client.invalidateQueries({ queryKey: ["detail", "a"] })
    await settle()
    expect(s.observer.getCurrentResult().isFetching).toBe(true)
    expect(readSinceOpened(s.observer.getCurrentResult())).toBe("first")
    answer("second")
    await settle()
    s.open(null)
    s.open("a")
    expect(readSinceOpened(s.observer.getCurrentResult())).toBeUndefined()
    s.stop()
  })
})
