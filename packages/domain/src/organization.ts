import { organization } from "@workspace/db/schema";
import type { ModuleName } from "@workspace/db/schema";
import { resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import { loadOrganization } from "./lookups";
import type { Db } from "./types";

/** What staff screens may know about the deployment's one organization row. The signing key reference is never part of it, only whether one is set. */
export type OrganizationRecord = {
  id: string;
  name: string;
  type: string;
  currency: string;
  /** An IANA zone name. The organization's day (every "today" the server decides) is the calendar date in this zone. */
  timezone: string;
  guardianRequiredBelowAge: number;
  overdueGraceDays: number;
  overdueAction: string;
  discountCommissionBasis: string;
  enabledModules: Partial<Record<ModuleName, boolean>>;
  signingKeyConfigured: boolean;
};

type Row = typeof organization.$inferSelect;

export function toOrganizationRecord(o: Row): OrganizationRecord {
  return {
    id: o.id,
    name: o.name,
    type: o.type,
    currency: o.currency,
    timezone: o.timezone,
    guardianRequiredBelowAge: o.guardianRequiredBelowAge,
    overdueGraceDays: o.overdueGraceDays,
    overdueAction: o.overdueAction,
    discountCommissionBasis: o.discountCommissionBasis,
    enabledModules: o.enabledModules,
    signingKeyConfigured: !!o.signingKeyRef,
  };
}

/**
 * The organization's settings, read only. Any active staff member may read them: the screens need the time zone to label "today" the way the server
 * decides it, and the other values are what the rules already apply to everyone. Students, guardians and a lecturer who is not staff are refused.
 * Changing the settings is a separate service (it needs its own permission and an audit row); there is none yet.
 */
export function createOrganizationService(db: Db) {
  return {
    async get(input: { actor: string }): Promise<OrganizationRecord> {
      const identity = await resolveIdentity(db, input.actor);
      if (!identity?.active || !identity.portals.admin) throw new ServiceError("forbidden", "Only staff can see the organization settings.");
      return toOrganizationRecord(await loadOrganization(db));
    },
  };
}

export type OrganizationService = ReturnType<typeof createOrganizationService>;
