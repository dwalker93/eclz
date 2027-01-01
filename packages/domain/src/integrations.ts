import { and, eq, gte, max, sql } from "drizzle-orm";
import { notification } from "@workspace/db/schema";
import { requirePermission } from "./authorization";
import { loadOrganization, sqlCount } from "./lookups";
import { activeChannels } from "./notifications";
import type { Db } from "./types";

const RECENT_DAYS = 7;

export type IntegrationStatus = {
  sms: { configured: boolean; switchedOn: boolean; lastSentAt: Date | null; failedRecently: number; unconfirmed: number };
  jobs: { configured: boolean };
};

/**
 * What the Integrations screen may know about outside services. The settings themselves live in the server environment; only whether they are
 * there is passed in, never a value. `organization.update`, as an all-branches assignment.
 */
export function createIntegrationService(db: Db, opts: { now?: () => Date; smsConfigured?: boolean; jobsConfigured?: boolean } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();
  const allow = (actor: string) => requirePermission(db, actor, "organization.update");
  return {
    allow: (input: { actor: string }) => allow(input.actor),
    async status(input: { actor: string }): Promise<IntegrationStatus> {
      await allow(input.actor);
      const org = await loadOrganization(db);
      const channels = await activeChannels(db, org);
      const sms = eq(notification.channel, "sms");
      const since = new Date(now().getTime() - RECENT_DAYS * 24 * 60 * 60 * 1000);
      const [sent] = await db.select({ at: max(notification.sentAt) }).from(notification).where(sms);
      const [failed] = await db
        .select({ n: sqlCount })
        .from(notification)
        .where(and(sms, eq(notification.status, "failed"), gte(sql`coalesce(${notification.attemptedAt}, ${notification.createdAt})`, since.toISOString())));
      const [unconfirmed] = await db.select({ n: sqlCount }).from(notification).where(and(sms, eq(notification.status, "unconfirmed")));
      return {
        sms: {
          configured: opts.smsConfigured === true,
          switchedOn: channels.includes("sms"),
          lastSentAt: sent?.at ?? null,
          failedRecently: failed!.n,
          unconfirmed: unconfirmed!.n,
        },
        jobs: { configured: opts.jobsConfigured === true },
      };
    },
  };
}

export type IntegrationService = ReturnType<typeof createIntegrationService>;
