import type { OrganizationRow } from "./types"

/**
 * The organization settings form and what it sends. The server decides everything that matters (the bounds, the locked fields, a time zone that cannot change
 * once billed, a stale save); these helpers only keep the form honest: they turn the loaded settings into form text, say what is wrong with a value before it is
 * sent, and build the `{ changes, expected }` body from the form and the settings it started from.
 */

/** The bounds the server enforces; the form shows the same messages so a refusal reads the same either way. */
export const NAME_MAX = 120
export const GUARDIAN_AGE_MAX = 25
export const GRACE_DAYS_MAX = 365

export type SettingsForm = {
  name: string
  timezone: string
  guardianRequiredBelowAge: string
  overdueGraceDays: string
  overdueAction: string
  discountCommissionBasis: string
  enabledModules: Record<string, boolean>
}

export type SettingsErrors = Partial<Record<"name" | "timezone" | "guardianRequiredBelowAge" | "overdueGraceDays", string>>

/** The form for a loaded organization. Every module in `moduleNames` has a switch, on only when the organization has it on. */
export function toForm(org: OrganizationRow, moduleNames: readonly string[]): SettingsForm {
  return {
    name: org.name,
    timezone: org.timezone,
    guardianRequiredBelowAge: String(org.guardianRequiredBelowAge),
    overdueGraceDays: String(org.overdueGraceDays),
    overdueAction: org.overdueAction,
    discountCommissionBasis: org.discountCommissionBasis,
    enabledModules: Object.fromEntries(moduleNames.map((n) => [n, org.enabledModules[n] === true])),
  }
}

const wholeNumber = (text: string, min: number, max: number): number | null => {
  if (!/^\d+$/.test(text.trim())) return null
  const n = Number(text.trim())
  return n >= min && n <= max ? n : null
}

export function isKnownTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** What is wrong with the form, field by field. An empty object means it can be sent. */
export function validateForm(form: SettingsForm): SettingsErrors {
  const errors: SettingsErrors = {}
  const name = form.name.trim()
  if (name.length < 1 || name.length > NAME_MAX) errors.name = `Enter a name of 1 to ${NAME_MAX} characters.`
  if (form.timezone.trim() === "" || !isKnownTimeZone(form.timezone)) errors.timezone = "Choose a time zone."
  if (wholeNumber(form.guardianRequiredBelowAge, 0, GUARDIAN_AGE_MAX) === null)
    errors.guardianRequiredBelowAge = `Enter a whole number of years from 0 to ${GUARDIAN_AGE_MAX}.`
  if (wholeNumber(form.overdueGraceDays, 0, GRACE_DAYS_MAX) === null)
    errors.overdueGraceDays = `Enter a whole number of days from 0 to ${GRACE_DAYS_MAX}.`
  return errors
}

/** The form as it would be saved: the name trimmed, the numbers as written without spaces or leading zeros. */
function normalized(form: SettingsForm): SettingsForm {
  const num = (t: string) => (/^\d+$/.test(t.trim()) ? String(Number(t.trim())) : t.trim())
  return {
    ...form,
    name: form.name.trim(),
    timezone: form.timezone.trim(),
    guardianRequiredBelowAge: num(form.guardianRequiredBelowAge),
    overdueGraceDays: num(form.overdueGraceDays),
  }
}

/** True when the form differs from the settings it started from (an untrimmed name or a leading zero is not a difference). */
export function isDirty(form: SettingsForm, baseline: OrganizationRow, moduleNames: readonly string[]): boolean {
  return JSON.stringify(normalized(form)) !== JSON.stringify(toForm(baseline, moduleNames))
}

/**
 * The body of the save: only the fields that differ from `baseline` (the settings the form started from, not whatever is loaded now), and for each of
 * them the baseline value as `expected`, so the server can tell a save made from an old copy. Null when nothing differs or the form is not valid.
 */
export function buildSave(
  form: SettingsForm,
  baseline: OrganizationRow,
  moduleNames: readonly string[]
): { changes: Record<string, unknown>; expected: Record<string, unknown> } | null {
  if (Object.keys(validateForm(form)).length > 0) return null
  const next = normalized(form)
  const was = toForm(baseline, moduleNames)
  const changes: Record<string, unknown> = {}
  const expected: Record<string, unknown> = {}
  if (next.name !== was.name) {
    changes.name = next.name
    expected.name = was.name
  }
  if (next.timezone !== was.timezone) {
    changes.timezone = next.timezone
    expected.timezone = was.timezone
  }
  if (next.guardianRequiredBelowAge !== was.guardianRequiredBelowAge) {
    changes.guardianRequiredBelowAge = Number(next.guardianRequiredBelowAge)
    expected.guardianRequiredBelowAge = baseline.guardianRequiredBelowAge
  }
  if (next.overdueGraceDays !== was.overdueGraceDays) {
    changes.overdueGraceDays = Number(next.overdueGraceDays)
    expected.overdueGraceDays = baseline.overdueGraceDays
  }
  if (next.overdueAction !== was.overdueAction) {
    changes.overdueAction = next.overdueAction
    expected.overdueAction = was.overdueAction
  }
  if (next.discountCommissionBasis !== was.discountCommissionBasis) {
    changes.discountCommissionBasis = next.discountCommissionBasis
    expected.discountCommissionBasis = was.discountCommissionBasis
  }
  const moved = moduleNames.filter((n) => next.enabledModules[n] !== was.enabledModules[n])
  if (moved.length > 0) {
    changes.enabledModules = Object.fromEntries(moved.map((n) => [n, next.enabledModules[n]]))
    expected.enabledModules = Object.fromEntries(moved.map((n) => [n, was.enabledModules[n]]))
  }
  return Object.keys(changes).length === 0 ? null : { changes, expected }
}

/** The zones to offer: every one the runtime knows, and the current zone even if the runtime does not list it. */
export function timeZoneOptions(current: string): { value: string; label: string }[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? []
  const names = supported.includes(current) || current === "" ? supported : [current, ...supported]
  return names.map((value) => ({ value, label: value.replace(/_/g, " ") }))
}

/** How many of the listed modules the form has on. */
export function enabledCount(form: SettingsForm, moduleNames: readonly string[]): number {
  return moduleNames.filter((n) => form.enabledModules[n] === true).length
}

/**
 * What the settings page shows for the state of its query. A first load that fails blocks, and so does a refusal (401 or 403) at any time, because the
 * person may no longer see these settings. Any other failure of a refresh keeps the form (and the edits in it) and is shown beside it.
 */
export function settingsView(q: { isPending: boolean; isError: boolean; hasData: boolean; status?: number }): "loading" | "blocked" | "form" | "form_with_error" {
  if (q.isPending) return "loading"
  if (!q.hasData) return "blocked"
  if (!q.isError) return "form"
  return q.status === 401 || q.status === 403 ? "blocked" : "form_with_error"
}

/**
 * What the form may do while one of its two requests is on its way. A save and a reload both end by replacing the form's starting point, so neither may begin
 * while the other runs, and a reload's answer can never land on top of a save (or reset one) that it did not know about.
 */
export const settingsActions = ({ dirty, saving, reloading }: { dirty: boolean; saving: boolean; reloading: boolean }) => ({
  canSave: dirty && !saving && !reloading,
  canReset: dirty && !saving && !reloading,
  canReload: !saving && !reloading,
  /** The fields stay as they are while either request runs. */
  locked: saving || reloading,
})
