import type { MarkEntry, MarkResult } from "./types"

/** The most marks one `POST .../mark` accepts. */
export const MARK_BATCH = 500

export function inBatches<T>(items: T[], size = MARK_BATCH): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** A save that stopped part way: `saved` of `total` marks are on the server, the rest were not sent or were refused. */
export class PartialSaveError extends Error {
  constructor(
    readonly saved: number,
    readonly total: number,
    readonly failure: unknown
  ) {
    super(failure instanceof Error ? failure.message : "The save stopped part way.")
    this.name = "PartialSaveError"
  }
}

/**
 * The entries the server took from a save, given how it ended: all of them when it succeeded, the first `saved` of a save that stopped part way (the
 * batches go one after the other, in order), and none when it failed outright or the error is of another kind.
 */
export function acceptedEntries<T>(entries: T[], error?: unknown): T[] {
  if (error === undefined) return entries
  if (error instanceof PartialSaveError) return entries.slice(0, error.saved)
  return []
}

/**
 * Sends the entries in batches the server accepts, one after the other, and adds the answers up. The first batch that fails stops the save: the batches
 * before it stay saved, and the error says how many. A failure of the first batch is the plain error, since nothing was saved.
 */
export async function sendInBatches(entries: MarkEntry[], send: (batch: MarkEntry[]) => Promise<MarkResult>, size = MARK_BATCH): Promise<MarkResult> {
  const total: MarkResult = { marked: 0, changed: 0, notifications: 0 }
  let saved = 0
  for (const batch of inBatches(entries, size)) {
    let r: MarkResult
    try {
      r = await send(batch)
    } catch (e) {
      if (saved === 0) throw e
      throw new PartialSaveError(saved, entries.length, e)
    }
    total.marked += r.marked
    total.changed += r.changed
    total.notifications += r.notifications
    saved += batch.length
  }
  return total
}
