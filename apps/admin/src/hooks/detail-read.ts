/**
 * The data of a detail query only when it was read successfully since the query was switched to (the sheet was opened): a copy cached from earlier, or
 * one whose latest read failed, is left out. A later background refetch keeps the data on screen while it runs.
 */
export function readSinceOpened<T>(q: { data: T | undefined; isSuccess: boolean; isFetchedAfterMount: boolean }): T | undefined {
  return q.isSuccess && q.isFetchedAfterMount ? q.data : undefined
}
