/**
 * One request at a time for each key, and only the latest answer counts: a key that is cancelled (or a gate that is cleared) makes the answer
 * of the request already on its way be ignored.
 */
export function createRequestGate() {
  const pending = new Map<string, number>()
  let turn = 0
  return {
    /** The new request's number, or null when one is already pending for this key. */
    begin(key: string): number | null {
      if (pending.has(key)) return null
      pending.set(key, ++turn)
      return turn
    },
    /** Whether this answer may still be used. It ends the request. */
    take(key: string, request: number): boolean {
      if (pending.get(key) !== request) return false
      pending.delete(key)
      return true
    },
    cancel(key: string) {
      pending.delete(key)
    },
    clear() {
      pending.clear()
    },
  }
}
