/** What the question bank directory and sheet show, as plain functions. */
import type { BankListParams } from "./types"

export const BANK_PAGE_SIZE = 20
const ALL = "all"

/** The query string of `GET /admin/question-bank`: "all" and an empty search are left out. */
export function bankListQuery(p: BankListParams): URLSearchParams {
  const qs = new URLSearchParams({ limit: String(BANK_PAGE_SIZE), offset: String(Math.max(0, p.page) * BANK_PAGE_SIZE) })
  const search = p.search.trim().slice(0, 100)
  if (search) qs.set("q", search)
  if (p.lecturerId && p.lecturerId !== ALL) qs.set("lecturerId", p.lecturerId)
  return qs
}

export const hasActiveFilters = (p: Pick<BankListParams, "search" | "lecturerId">) =>
  p.search.trim().length > 0 || (p.lecturerId !== "" && p.lecturerId !== ALL)

/** "Used in 2 exams", or "Not used" for a question no exam holds. */
export function usedText(n: number): string {
  if (n <= 0) return "Not used"
  return n === 1 ? "Used in 1 exam" : `Used in ${n} exams`
}

/** The question text cut to one line for a table row, on a word where it can be. */
export function preview(body: string, max = 120): string {
  const text = body.replace(/\s+/g, " ").trim()
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = cut.lastIndexOf(" ")
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** The letter of the right option, or null when none is marked. */
export const correctKey = (options: { key: string; isCorrect: boolean }[]) => options.find((o) => o.isCorrect)?.key ?? null
