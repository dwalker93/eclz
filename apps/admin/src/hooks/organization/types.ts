/** `GET /admin/organization`. The signing key reference is never sent, only whether one is set. */
export type OrganizationRow = {
  id: string
  name: string
  type: string
  currency: string
  /** An IANA zone name. The organization's day is the calendar date in this zone. */
  timezone: string
  guardianRequiredBelowAge: number
  overdueGraceDays: number
  overdueAction: string
  discountCommissionBasis: string
  enabledModules: Record<string, boolean | undefined>
  signingKeyConfigured: boolean
}
