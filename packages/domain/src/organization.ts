import { COMMISSION_BASES, invoiceItem, MODULES, organization, OVERDUE_ACTIONS } from "@workspace/db/schema";
import type { ModuleName } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { writeAudit } from "./audit";
import { authorize, requirePermission, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import { loadOrganization } from "./lookups";
import type { Db } from "./types";

/** The settings a person with `organization.update` may change. Everything else on the row is shown but never changed here. */
export const EDITABLE_ORGANIZATION_FIELDS = [
  "name",
  "timezone",
  "guardianRequiredBelowAge",
  "overdueGraceDays",
  "overdueAction",
  "discountCommissionBasis",
  "enabledModules",
] as const;
/** Named so the refusal can say why: the type has no change process, a currency change would relabel money already recorded, and the signing key is a secret. */
export const LOCKED_ORGANIZATION_FIELDS = ["id", "type", "currency", "signingKeyRef", "signingKeyConfigured", "createdAt"] as const;
type EditableField = (typeof EDITABLE_ORGANIZATION_FIELDS)[number];
/** How a field reads in a message to a person. */
const FIELD_LABELS: Record<EditableField, string> = {
  name: "name",
  timezone: "time zone",
  guardianRequiredBelowAge: "guardian age",
  overdueGraceDays: "grace days",
  overdueAction: "overdue action",
  discountCommissionBasis: "commission basis",
  enabledModules: "module switches",
};

const NAME_MAX = 120;
const GUARDIAN_AGE_MAX = 25;
const GRACE_DAYS_MAX = 365;

/**
 * True when the runtime knows the zone as an IANA name. A signed numeric offset such as "+05:30" is refused even though `Intl` accepts it: PostgreSQL reads
 * the same text as a POSIX zone with the opposite sign, so the server's day and the database's day would disagree.
 */
export function isKnownTimeZone(value: string): boolean {
  if (/^[+-]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const isWholeNumber = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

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

/** What `get` and `update` answer: the settings, and whether the caller may change them (the screens show a read-only form when not). */
export type OrganizationView = OrganizationRecord & { canUpdate: boolean };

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
 * The organization's settings. Any active staff member may read them: the screens need the time zone to label "today" the way the server decides it,
 * and the other values are what the rules already apply to everyone. Students, guardians and a lecturer who is not staff are refused.
 *
 * `update` needs `organization.update` (all branches). It changes only the fields in `EDITABLE_ORGANIZATION_FIELDS`; a locked or unknown field is refused,
 * not ignored. The caller sends the values it loaded as `expected` for every field it changes, and the save is refused (`settings_changed`) if the stored
 * value moved meanwhile. A change that changes nothing is refused. The time zone cannot change once any invoice item exists (`timezone_locked`): every
 * stored period and date was decided in the old zone. One audit row holds the before and after of the changed fields only, never the signing key.
 */
export function createOrganizationService(db: Db) {
  return {
    async get(input: { actor: string }): Promise<OrganizationView> {
      const identity = await resolveIdentity(db, input.actor);
      if (!identity?.active || !identity.portals.admin) throw new ServiceError("forbidden", "Only staff can see the organization settings.");
      return { ...toOrganizationRecord(await loadOrganization(db)), canUpdate: await authorize(db, input.actor, "organization.update") };
    },

    async update(input: { actor: string; changes: Record<string, unknown>; expected: Record<string, unknown> }): Promise<OrganizationView> {
      return db.transaction(async (tx) => {
        await requirePermission(tx, input.actor, "organization.update");

        const changes = input.changes ?? {};
        const expected = input.expected ?? {};
        for (const key of Object.keys(changes)) {
          if ((LOCKED_ORGANIZATION_FIELDS as readonly string[]).includes(key))
            throw new ServiceError("invalid_input", `The ${key} cannot be changed here.`);
          if (!(EDITABLE_ORGANIZATION_FIELDS as readonly string[]).includes(key)) throw new ServiceError("invalid_input", `Unknown setting: ${key}.`);
        }

        const [current] = await tx.select().from(organization).for("update");
        if (!current) throw new ServiceError("not_found", "There is no organization.");

        const set: Partial<Record<EditableField, unknown>> = {};
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        /** The stored value a field is compared with, and what the caller must have loaded for it. */
        const stale = (field: EditableField) => new ServiceError("settings_changed", `The ${FIELD_LABELS[field]} was changed by someone else. Reload the settings and try again.`);
        /**
         * A field the caller edited is one whose requested value differs from the value it loaded; an unedited field is left alone whatever the stored value
         * is. An edited field is refused as stale when the stored value is not the one loaded, even if the stored value now equals the requested one.
         */
        const record = (field: EditableField, was: unknown, now: unknown, loaded: unknown) => {
          if (now === loaded) return;
          if (loaded !== was) throw stale(field);
          set[field] = now;
          before[field] = was;
          after[field] = now;
        };

        if ("name" in changes) {
          const v = changes.name;
          if (typeof v !== "string" || v.trim().length < 1 || v.trim().length > NAME_MAX)
            throw new ServiceError("invalid_input", `The name must be 1 to ${NAME_MAX} characters.`);
          // PostgreSQL text cannot hold a NUL character; refuse it here rather than fail at the write.
          if (v.includes("\u0000")) throw new ServiceError("invalid_input", "The name cannot contain a NUL character.");
          record("name", current.name, v.trim(), expected.name);
        }
        if ("guardianRequiredBelowAge" in changes) {
          const v = changes.guardianRequiredBelowAge;
          if (!isWholeNumber(v, 0, GUARDIAN_AGE_MAX))
            throw new ServiceError("invalid_input", `The guardian age must be a whole number from 0 to ${GUARDIAN_AGE_MAX}.`);
          record("guardianRequiredBelowAge", current.guardianRequiredBelowAge, v, expected.guardianRequiredBelowAge);
        }
        if ("overdueGraceDays" in changes) {
          const v = changes.overdueGraceDays;
          if (!isWholeNumber(v, 0, GRACE_DAYS_MAX))
            throw new ServiceError("invalid_input", `The grace days must be a whole number from 0 to ${GRACE_DAYS_MAX}.`);
          record("overdueGraceDays", current.overdueGraceDays, v, expected.overdueGraceDays);
        }
        if ("overdueAction" in changes) {
          const v = changes.overdueAction;
          if (typeof v !== "string" || !(OVERDUE_ACTIONS as readonly string[]).includes(v))
            throw new ServiceError("invalid_input", `The overdue action must be one of: ${OVERDUE_ACTIONS.join(", ")}.`);
          record("overdueAction", current.overdueAction, v, expected.overdueAction);
        }
        if ("discountCommissionBasis" in changes) {
          const v = changes.discountCommissionBasis;
          if (typeof v !== "string" || !(COMMISSION_BASES as readonly string[]).includes(v))
            throw new ServiceError("invalid_input", `The commission basis must be one of: ${COMMISSION_BASES.join(", ")}.`);
          record("discountCommissionBasis", current.discountCommissionBasis, v, expected.discountCommissionBasis);
        }
        if ("timezone" in changes) {
          const v = changes.timezone;
          if (typeof v !== "string" || !isKnownTimeZone(v)) throw new ServiceError("invalid_input", "The time zone must be an IANA name such as Asia/Colombo.");
          if (v !== expected.timezone) {
            if (expected.timezone !== current.timezone) throw stale("timezone");
            const [billed] = await tx.select({ id: invoiceItem.id }).from(invoiceItem).limit(1);
            if (billed)
              throw new ServiceError(
                "timezone_locked",
                "The time zone cannot change once anything has been billed: every period and date already stored was decided in the current zone.",
              );
            record("timezone", current.timezone, v, expected.timezone);
          }
        }
        if ("enabledModules" in changes) {
          const v = changes.enabledModules;
          if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ServiceError("invalid_input", "The modules must be a list of switches.");
          const wanted = v as Record<string, unknown>;
          for (const [name, on] of Object.entries(wanted)) {
            if (!(MODULES as readonly string[]).includes(name)) throw new ServiceError("invalid_input", `Unknown module: ${name}.`);
            if (typeof on !== "boolean") throw new ServiceError("invalid_input", `The ${name} switch must be on or off.`);
          }
          const loaded = expected.enabledModules;
          // The map the caller loaded must be there and well formed, or nothing it says about a switch can be trusted. A switch it leaves out was off.
          if (Object.keys(wanted).length > 0 && (typeof loaded !== "object" || loaded === null || Array.isArray(loaded))) throw stale("enabledModules");
          const loadedMap = (typeof loaded === "object" && loaded !== null && !Array.isArray(loaded) ? loaded : {}) as Record<string, unknown>;
          const stored = current.enabledModules as Partial<Record<ModuleName, boolean>>;
          const nextModules: Partial<Record<ModuleName, boolean>> = { ...stored };
          const wasChanged: Record<string, boolean> = {};
          const nowChanged: Record<string, boolean> = {};
          for (const [name, value] of Object.entries(wanted)) {
            const on = value as boolean; // checked above
            const was = stored[name as ModuleName] === true;
            const loadedValue = loadedMap[name];
            if (loadedValue !== undefined && typeof loadedValue !== "boolean") throw stale("enabledModules");
            const loadedOn = loadedValue === true;
            if (on === loadedOn) continue;
            if (loadedOn !== was) throw stale("enabledModules");
            nextModules[name as ModuleName] = on;
            wasChanged[name] = was;
            nowChanged[name] = on;
          }
          if (Object.keys(nowChanged).length > 0) {
            set.enabledModules = nextModules;
            before.enabledModules = wasChanged;
            after.enabledModules = nowChanged;
          }
        }

        if (Object.keys(set).length === 0) throw new ServiceError("invalid_input", "Nothing to change.");

        const [updated] = await tx.update(organization).set(set as Partial<typeof organization.$inferInsert>).where(eq(organization.id, current.id)).returning();
        await writeAudit(tx, { actor: input.actor, action: "organization.update", entityType: "organization", entityId: current.id, before, after });
        return { ...toOrganizationRecord(updated!), canUpdate: true };
      });
    },
  };
}

export type OrganizationService = ReturnType<typeof createOrganizationService>;
