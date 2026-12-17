"use client"

import { useMemo, useState } from "react"
import type { ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Switch } from "@workspace/ui/components/switch"
import {
  Building2Icon,
  CheckCheckIcon,
  CircleAlertIcon,
  InfoIcon,
  KeyRoundIcon,
  LockIcon,
  RotateCcwIcon,
  SaveIcon,
  Settings2Icon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  WalletIcon,
} from "lucide-react"

import {
  buildSave,
  enabledCount,
  GRACE_DAYS_MAX,
  GUARDIAN_AGE_MAX,
  isDirty,
  NAME_MAX,
  timeZoneOptions,
  toForm,
  validateForm,
  settingsActions,
  settingsView,
  type SettingsForm,
} from "@/hooks/organization/organization-settings"
import type { OrganizationRow } from "@/hooks/organization/types"
import { useOrganization } from "@/hooks/organization/use-organization"
import { useUpdateOrganization } from "@/hooks/organization/use-update-organization"
import { ApiError } from "@/lib/api-client"
import {
  ORGANIZATION_MODULE_COUNT,
  ORGANIZATION_MODULE_GROUPS,
  commissionBasisHints,
  commissionBasisOptions,
  organizationTypeLabels,
  overdueActionHints,
  overdueActionOptions,
  type CommissionBasis,
  type OrganizationType,
  type OverdueAction,
} from "@/lib/organization-data"

const MODULE_NAMES = ORGANIZATION_MODULE_GROUPS.flatMap((g) =>
  g.modules.map((m) => m.name)
)

/** The organization's settings: loads them, and shows the form once they are here. */
export function OrganizationSettings() {
  const query = useOrganization()

  const view = settingsView({
    isPending: query.isPending,
    isError: query.isError,
    hasData: query.data !== undefined,
    status: query.error instanceof ApiError ? query.error.status : undefined,
  })
  if (view === "loading") {
    return (
      <PageFrame>
        <p role="status" className="text-sm text-muted-foreground">
          Loading the organization settings…
        </p>
      </PageFrame>
    )
  }
  if (view === "blocked" || !query.data) {
    return (
      <PageFrame>
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 text-sm text-destructive"
        >
          <span>
            {query.error instanceof ApiError
              ? query.error.message
              : "Could not load the organization settings."}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            {query.isFetching ? "Retrying" : "Try again"}
          </Button>
        </div>
      </PageFrame>
    )
  }
  return (
    <SettingsEditor
      organization={query.data}
      reload={async () => (await query.refetch()).data}
      refreshError={
        view === "form_with_error"
          ? query.error instanceof ApiError
            ? query.error.message
            : "Could not refresh the organization settings."
          : null
      }
      refreshing={query.isFetching}
      onRetryRefresh={() => void query.refetch()}
    />
  )
}

function PageFrame({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto size-full max-w-4xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Organization</h1>
        {children}
      </div>
    </main>
  )
}

function SettingsEditor({
  organization,
  reload,
  refreshError,
  refreshing,
  onRetryRefresh,
}: {
  organization: OrganizationRow
  reload: () => Promise<OrganizationRow | undefined>
  refreshError: string | null
  refreshing: boolean
  onRetryRefresh: () => void
}) {
  // The settings the form started from. `expected` in the save comes from here, never from a newer load, so a save made from an old copy is refused.
  const [baseline, setBaseline] = useState(organization)
  const [form, setForm] = useState<SettingsForm>(() =>
    toForm(organization, MODULE_NAMES)
  )
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [reloading, setReloading] = useState(false)
  const save = useUpdateOrganization()

  const readOnly = !organization.canUpdate
  // While a save is on its way the fields stay as they were sent, so what the form shows after the answer is what was saved.
  const dirty = isDirty(form, baseline, MODULE_NAMES)
  const actions = settingsActions({ dirty, saving: save.isPending, reloading })
  const locked = readOnly || actions.locked
  const errors = tried ? validateForm(form) : {}
  const zones = useMemo(
    () => timeZoneOptions(baseline.timezone),
    [baseline.timezone]
  )
  const onCount = enabledCount(form, MODULE_NAMES)
  const saveError = save.error
    ? save.error instanceof ApiError
      ? save.error
      : new ApiError(0, "error", "Could not save the settings.")
    : null

  function edit(change: (previous: SettingsForm) => SettingsForm) {
    setForm(change)
    setNotice(null)
    if (save.isError) save.reset()
  }
  function field<K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) {
    edit((previous) => ({ ...previous, [key]: value }))
  }

  function handleSave() {
    if (!actions.canSave) return
    setTried(true)
    if (Object.keys(validateForm(form)).length > 0) return
    const body = buildSave(form, baseline, MODULE_NAMES)
    if (!body) return
    save.mutate(body, {
      onSuccess: (saved) => {
        setBaseline(saved)
        setForm(toForm(saved, MODULE_NAMES))
        setTried(false)
        setNotice("Settings saved.")
      },
    })
  }

  function handleReset() {
    if (!actions.canReset) return
    setForm(toForm(baseline, MODULE_NAMES))
    setTried(false)
    setNotice(null)
    save.reset()
  }

  /** Throws away the edits and starts again from what is stored now. */
  async function handleReload() {
    // Never while a save is on its way (its answer would meet a form that was just replaced), and never twice.
    if (!actions.canReload) return
    setReloading(true)
    try {
      const fresh = await reload()
      if (fresh) {
        setBaseline(fresh)
        setForm(toForm(fresh, MODULE_NAMES))
        setTried(false)
        setNotice("Reloaded the current settings.")
        save.reset()
      }
    } finally {
      setReloading(false)
    }
  }

  return (
    <main className="mx-auto size-full max-w-4xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">
              Organization
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Settings for the single <code>organization</code> row: the name
              and time zone, the student and billing rules, and the module
              switches.
            </p>
          </div>
          {readOnly ? (
            <Badge variant="outline" className="rounded-full">
              <LockIcon aria-hidden="true" />
              Read only
            </Badge>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {dirty ? (
                <Badge
                  variant="outline"
                  className="rounded-full border-amber-600/20 bg-amber-500/10 text-amber-700 dark:border-amber-400/20 dark:text-amber-400"
                >
                  <CircleAlertIcon aria-hidden="true" />
                  Unsaved changes
                </Badge>
              ) : (
                <Badge variant="outline" className="rounded-full">
                  <CheckCheckIcon aria-hidden="true" />
                  No unsaved changes
                </Badge>
              )}
              <Button
                variant="outline"
                onClick={handleReset}
                disabled={!actions.canReset}
              >
                <RotateCcwIcon data-icon="inline-start" />
                Reset
              </Button>
              <Button onClick={handleSave} disabled={!actions.canSave}>
                <SaveIcon data-icon="inline-start" />
                {save.isPending ? "Saving" : "Save settings"}
              </Button>
            </div>
          )}
        </div>

        {readOnly ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border bg-muted/40 px-4 py-3 text-sm"
          >
            <InfoIcon
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span>
              You can see these settings but not change them. Changing them
              needs the <code>organization.update</code> permission, which
              root administrators have.
            </span>
          </div>
        ) : null}

        {notice ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border bg-muted/40 px-4 py-3 text-sm"
          >
            <InfoIcon
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span>{notice}</span>
          </div>
        ) : null}

        {refreshError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            <span>
              {refreshError} Your edits are still here; the settings shown may
              be out of date.
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={onRetryRefresh}
              disabled={refreshing}
            >
              {refreshing ? "Retrying" : "Try again"}
            </Button>
          </div>
        ) : null}

        {saveError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            <span>{saveError.message}</span>
            {saveError.code === "settings_changed" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleReload()}
                disabled={!actions.canReload}
              >
                {reloading ? "Reloading" : "Reload settings"}
              </Button>
            ) : null}
          </div>
        ) : null}

        <Card className="gap-0 py-0">
          <CardHeader className="border-b px-4 py-4 sm:px-6">
            <CardTitle className="flex items-center gap-2">
              <Building2Icon
                className="size-4 text-muted-foreground"
                aria-hidden="true"
              />
              General
            </CardTitle>
            <CardDescription>
              Identity, locale and the signing key status.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 px-4 py-5 sm:px-6">
            <FormField
              label="Organization name"
              htmlFor="org-name"
              required
              error={errors.name}
              hint={`Up to ${NAME_MAX} characters.`}
            >
              <Input
                id="org-name"
                value={form.name}
                onChange={(event) => field("name", event.target.value)}
                aria-invalid={errors.name ? true : undefined}
                disabled={locked}
              />
            </FormField>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <LockedValue
                label="Type"
                value={
                  organizationTypeLabels[organization.type as OrganizationType] ??
                  organization.type
                }
                hint="Fixed for this deployment."
              />
              <LockedValue
                label="Currency"
                value={organization.currency}
                hint="Fixed: a change would relabel amounts already recorded without converting them."
              />

              <FormField
                label="Time zone"
                htmlFor="org-timezone"
                error={errors.timezone}
                hint="Decides what “today” means for billing, rates and attendance. It cannot be changed once anything has been billed."
              >
                <Select
                  items={zones}
                  value={form.timezone}
                  onValueChange={(value) =>
                    field("timezone", value ?? baseline.timezone)
                  }
                  disabled={locked}
                >
                  <SelectTrigger id="org-timezone" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {zones.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
              <div className="flex items-start gap-2">
                <KeyRoundIcon
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-2 text-sm font-medium">
                    Signing key
                    {organization.signingKeyConfigured ? (
                      <Badge
                        variant="outline"
                        className="rounded-full border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-400"
                      >
                        <ShieldCheckIcon aria-hidden="true" />
                        Configured
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="rounded-full">
                        Not configured
                      </Badge>
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Only whether a key is set is shown. The key itself is never
                    sent to this page or entered here.
                  </span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="border-b px-4 py-4 sm:px-6">
            <CardTitle className="flex items-center gap-2">
              <WalletIcon
                className="size-4 text-muted-foreground"
                aria-hidden="true"
              />
              Student &amp; billing rules
            </CardTitle>
            <CardDescription>
              Guardian requirement, overdue behaviour and the discount
              commission basis.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 px-4 py-5 sm:px-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                label="Guardian required below age"
                htmlFor="org-guardian-age"
                required
                error={errors.guardianRequiredBelowAge}
                hint={`Students younger than this need a guardian on file (0 to ${GUARDIAN_AGE_MAX}).`}
              >
                <Input
                  id="org-guardian-age"
                  type="number"
                  min={0}
                  max={GUARDIAN_AGE_MAX}
                  step={1}
                  inputMode="numeric"
                  value={form.guardianRequiredBelowAge}
                  onChange={(event) =>
                    field("guardianRequiredBelowAge", event.target.value)
                  }
                  aria-invalid={
                    errors.guardianRequiredBelowAge ? true : undefined
                  }
                  disabled={locked}
                />
              </FormField>

              <FormField
                label="Overdue grace days"
                htmlFor="org-grace-days"
                required
                error={errors.overdueGraceDays}
                hint={`Days after the due date before an invoice is overdue (0 to ${GRACE_DAYS_MAX}).`}
              >
                <Input
                  id="org-grace-days"
                  type="number"
                  min={0}
                  max={GRACE_DAYS_MAX}
                  step={1}
                  inputMode="numeric"
                  value={form.overdueGraceDays}
                  onChange={(event) =>
                    field("overdueGraceDays", event.target.value)
                  }
                  aria-invalid={errors.overdueGraceDays ? true : undefined}
                  disabled={locked}
                />
              </FormField>

              <FormField
                label="Overdue action"
                htmlFor="org-overdue-action"
                hint={overdueActionHints[form.overdueAction as OverdueAction]}
              >
                <Select
                  items={overdueActionOptions}
                  value={form.overdueAction}
                  onValueChange={(value) =>
                    field("overdueAction", value ?? baseline.overdueAction)
                  }
                  disabled={locked}
                >
                  <SelectTrigger id="org-overdue-action" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {overdueActionOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>

              <FormField
                label="Discount commission basis"
                htmlFor="org-commission-basis"
                hint={`${commissionBasisHints[form.discountCommissionBasis as CommissionBasis]} A change applies to new commission entries only; entries already created keep the basis they used.`}
              >
                <Select
                  items={commissionBasisOptions}
                  value={form.discountCommissionBasis}
                  onValueChange={(value) =>
                    field(
                      "discountCommissionBasis",
                      value ?? baseline.discountCommissionBasis
                    )
                  }
                  disabled={locked}
                >
                  <SelectTrigger id="org-commission-basis" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {commissionBasisOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
            </div>
          </CardContent>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle className="flex items-center gap-2">
                <SlidersHorizontalIcon
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                Modules
              </CardTitle>
              <CardDescription>
                Optional features gated by <code>enabled_modules</code>.
              </CardDescription>
            </div>
            <Badge variant="outline" className="rounded-full">
              {onCount} of {ORGANIZATION_MODULE_COUNT} on
            </Badge>
          </CardHeader>

          <CardContent className="flex flex-col gap-5 px-4 py-5 sm:px-6">
            <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <InfoIcon
                className="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>
                A switch gates its screens and stops new use of the feature.
                Turning a module off does not delete its existing records.
              </span>
            </div>

            {ORGANIZATION_MODULE_GROUPS.map((group) => (
              <div key={group.label} className="flex flex-col gap-2">
                <div className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <Settings2Icon
                      className="size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    {group.label}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {group.description}
                  </span>
                </div>
                <ul className="divide-y rounded-lg border">
                  {group.modules.map((module) => (
                    <li
                      key={module.name}
                      className="flex items-start justify-between gap-4 px-3 py-3"
                    >
                      <div className="flex flex-col gap-0.5">
                        <span className="text-sm font-medium">
                          {module.label}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {module.description}
                        </span>
                        <span className="text-xs text-muted-foreground/80">
                          {module.effect}
                        </span>
                      </div>
                      <Switch
                        checked={form.enabledModules[module.name] === true}
                        onCheckedChange={(value) =>
                          edit((previous) => ({
                            ...previous,
                            enabledModules: {
                              ...previous.enabledModules,
                              [module.name]: value,
                            },
                          }))
                        }
                        disabled={locked}
                        aria-label={`Enable the ${module.label} module`}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </main>
  )
}

/** A setting that is shown but not changed here, with the reason. */
function LockedValue({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint: string
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <div className="flex h-9 items-center gap-2 rounded-md border border-input bg-muted/30 px-2.5 text-sm text-muted-foreground">
        <LockIcon className="size-3.5" aria-hidden="true" />
        {value}
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}

function FormField({
  label,
  htmlFor,
  required,
  error,
  hint,
  children,
}: {
  label: string
  htmlFor: string
  required?: boolean
  error?: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>
        {label}
        {required ? (
          <span className="ml-0.5 text-destructive" aria-hidden="true">
            *
          </span>
        ) : null}
      </Label>
      {children}
      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  )
}
