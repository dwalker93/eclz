import type { Decision, DecisionCounts, DecisionFilter, ReviewParams, RunRow, RunsParams, RunStatus, TargetClass } from "./types"

export const RUN_PAGE_SIZE = 20
export const REVIEW_PAGE_SIZE = 50
export const ALL = "all"

export const statusLabels: Record<RunStatus, string> = { draft: "Draft", confirmed: "Confirmed", discarded: "Discarded" }
export const decisionLabels: Record<Decision, string> = { move: "Move to next class", stay: "Stay in class", skip: "Skip", needs_review: "Needs review" }

export function runsQuery(p: RunsParams): URLSearchParams {
  const qs = new URLSearchParams({ limit: String(RUN_PAGE_SIZE), offset: String(Math.max(0, p.page) * RUN_PAGE_SIZE) })
  if (p.status !== ALL) qs.set("status", p.status)
  return qs
}

/** The review page's query string; the search is trimmed and cut at the server's 100 characters. */
export function reviewQuery(p: Omit<ReviewParams, "runId">): URLSearchParams {
  const qs = new URLSearchParams({ limit: String(REVIEW_PAGE_SIZE), offset: String(Math.max(0, p.page) * REVIEW_PAGE_SIZE) })
  const search = p.search.trim().slice(0, 100)
  if (search) qs.set("q", search)
  if (p.decision !== ALL) qs.set("decision", p.decision)
  return qs
}

/** "12 move · 3 stay · 1 needs review", leaving out the empty ones. */
export function countsText(counts: DecisionCounts): string {
  const parts = (["move", "stay", "skip", "needs_review"] as const).filter((d) => counts[d] > 0).map((d) => `${counts[d]} ${d === "needs_review" ? "needs review" : d}`)
  return parts.length > 0 ? parts.join(" · ") : "No items"
}

/** Confirm waits for every item to be settled: the server refuses a run with an item still needing review. */
export const canConfirm = (run: Pick<RunRow, "status" | "items" | "counts">) => run.status === "draft" && run.items > 0 && run.counts.needs_review === 0

export function confirmBlockedReason(run: Pick<RunRow, "status" | "items" | "counts">): string | null {
  if (run.status !== "draft") return `This run is ${statusLabels[run.status].toLowerCase()}.`
  if (run.items === 0) return "There is nothing to promote."
  if (run.counts.needs_review > 0) return `${run.counts.needs_review} ${run.counts.needs_review === 1 ? "item still needs" : "items still need"} a decision.`
  return null
}

export const hasReviewFilters = (p: Pick<ReviewParams, "search" | "decision">) => p.search.trim().length > 0 || p.decision !== ALL

/** One line for a class: "Science 7 · B1 · Colombo". */
export const classText = (c: { name: string; batchLabel: string | null; branch: string }) => [c.name, c.batchLabel, c.branch].filter(Boolean).join(" · ")

/** "full" when no seat is left, else "5 seats left", or nothing for an unlimited class. */
export function seatsText(t: Pick<TargetClass, "seatsLeft">): string {
  if (t.seatsLeft === null) return ""
  if (t.seatsLeft === 0) return "full"
  return t.seatsLeft === 1 ? "1 seat left" : `${t.seatsLeft} seats left`
}

export const decisionOptions = (all: DecisionFilter = "all") => [{ value: all, label: "Any decision" }, ...(Object.entries(decisionLabels) as [Decision, string][]).map(([value, label]) => ({ value, label }))]

/** A calendar day (`2027-04-01`) as "1 Apr 2027"; the day is never shifted by a time zone. Anything else is shown as given. */
export function formatDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return day
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return t.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" })
}
