import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { NOTIFICATION_CHANNELS, NOTIFICATION_STATUSES, notification, notificationChannel, notificationTemplate, user } from "@workspace/db/schema";
import { writeAudit } from "./audit";
import { moduleEnabled, requireModule, requirePermission } from "./authorization";
import { ServiceError } from "./errors";
import { loadOrganization, sqlCount } from "./lookups";
import { activeChannels, camelPlaceholder, composeMessage, type NotificationEvent } from "./notifications";
import { type Db, type Tx } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export type NotificationChannelName = (typeof NOTIFICATION_CHANNELS)[number];
export type ExternalChannel = Exclude<NotificationChannelName, "in_app">;
export type NotificationStatusName = (typeof NOTIFICATION_STATUSES)[number];
export const EXTERNAL_CHANNELS: ExternalChannel[] = ["sms", "email", "push"];
const MODULE_OF = { sms: "sms", email: "email", push: "web_push" } as const;

/** The events something in the app queues today, with the placeholders their payloads fill. */
export const SENT_EVENTS = {
  attendance_marked: ["studentName", "courseName", "sessionDate"],
  class_cancelled: ["studentName", "courseName", "sessionDate", "startsAt"],
  exam_published: ["examTitle", "opensAt", "closesAt", "examDate"],
  installment_due: ["studentName", "amountDue", "dueDate"],
  installment_overdue: ["studentName", "amountDue", "dueDate"],
} as const satisfies Partial<Record<NotificationEvent, readonly string[]>>;
export type SentEvent = keyof typeof SENT_EVENTS;
export const SENT_EVENT_NAMES = Object.keys(SENT_EVENTS) as SentEvent[];

const recipientName = sql<string>`COALESCE(NULLIF(${user.name}, ''), ${user.username}, ${user.email}, ${user.phone}, '')`;

export type NotificationFilters = { search?: string; channel?: NotificationChannelName; status?: NotificationStatusName; event?: string };

/**
 * Reads and repairs of the admin Notifications screen. Notifications carry no branch, so every method needs `notifications.manage` as an
 * all-branches assignment. `smsConfigured` says whether this deployment has an SMS provider; no provider exists for email or push.
 */
export function createNotificationAdminService(db: Db, opts: { now?: () => Date; smsConfigured?: boolean } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();
  const available: Record<ExternalChannel, boolean> = { sms: opts.smsConfigured === true, email: false, push: false };
  const allow = (actor: string) => requirePermission(db, actor, "notifications.manage");

  /** A repair only makes sense while the channel can send: otherwise the next dispatch would just fail the row again. */
  async function assertCanSend(tx: Tx, channel: ExternalChannel) {
    const org = await loadOrganization(tx);
    if (!available[channel]) throw new ServiceError("operation_conflict", "This channel has no provider configured, so the message cannot be sent.");
    if (!(await activeChannels(tx, org)).includes(channel)) throw new ServiceError("operation_conflict", "This channel is switched off, so the message cannot be sent.");
  }

  async function lockRow(tx: Tx, id: string) {
    const [row] = await tx.select().from(notification).where(eq(notification.id, id)).for("update");
    if (!row) throw new ServiceError("not_found", "Notification not found.");
    return row;
  }

  return {
    /** One page of the delivery log, newest first, and the totals of the whole log. */
    async list(input: NotificationFilters & { actor: string; limit?: number; offset?: number }) {
      await allow(input.actor);
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);
      const search = input.search?.trim();
      const like = search ? `%${likeEscape(search)}%` : null;
      const cond: SQL | undefined = and(
        input.channel ? eq(notification.channel, input.channel) : undefined,
        input.status ? eq(notification.status, input.status) : undefined,
        input.event ? eq(notification.event, input.event) : undefined,
        like
          ? or(
              sql`${recipientName} ILIKE ${like}`,
              sql`${user.phone} ILIKE ${like}`,
              sql`${user.email} ILIKE ${like}`,
              sql`${notification.eventKey} ILIKE ${like}`,
              sql`${notification.error} ILIKE ${like}`,
              sql`${notification.payload}::text ILIKE ${like}`,
            )
          : undefined,
      );
      return db.transaction(async (tx) => {
        const { timezone } = await loadOrganization(tx);
        const [{ n } = { n: 0 }] = await tx.select({ n: sqlCount }).from(notification).innerJoin(user, eq(user.id, notification.userId)).where(cond);
        const rows = await tx
          .select({ row: notification, name: recipientName, phone: user.phone, email: user.email, subject: notificationTemplate.subject, body: notificationTemplate.body })
          .from(notification)
          .innerJoin(user, eq(user.id, notification.userId))
          .leftJoin(notificationTemplate, eq(notificationTemplate.id, notification.templateId))
          .where(cond)
          // One event queues many rows at one instant, so the id settles their order.
          .orderBy(desc(notification.createdAt), desc(notification.id))
          .limit(limit)
          .offset(offset);
        const count = (where: SQL) => sql<number>`count(*) FILTER (WHERE ${where})::int`;
        const [summary = { total: 0, waiting: 0, failed: 0, unconfirmed: 0 }] = await tx
          .select({
            total: sqlCount,
            waiting: count(inArray(notification.status, ["queued", "sending"])),
            failed: count(eq(notification.status, "failed")),
            unconfirmed: count(eq(notification.status, "unconfirmed")),
          })
          .from(notification);
        return {
          notifications: rows.map(({ row, name, phone, email, subject, body }) => ({
            id: row.id,
            event: row.event,
            channel: row.channel as NotificationChannelName,
            status: row.status as NotificationStatusName,
            eventKey: row.eventKey,
            createdAt: row.createdAt,
            sentAt: row.sentAt,
            readAt: row.readAt,
            error: row.error,
            recipient: name,
            /** Where an external message goes. */
            address: row.channel === "sms" ? phone : row.channel === "email" ? email : null,
            /** The latest attempt: its number, and what it handed to the provider. */
            attempts: row.attempts,
            attemptedAt: row.attemptedAt,
            attemptedTo: row.attemptedTo,
            attemptedSubject: row.attemptedSubject,
            attemptedBody: row.attemptedBody,
            // As the dispatcher writes it from the template as it is now; in-app messages use the built-in wording.
            message: composeMessage(row.event, row.payload as Record<string, unknown> | null, row.channel !== "in_app" && body !== null ? { subject, body } : null, timezone),
          })),
          total: n,
          summary,
          timezone,
        };
      }, SNAPSHOT);
    },

    /** Puts one failed external message back in the queue. */
    async retry(input: { actor: string; id: string }): Promise<void> {
      await allow(input.actor);
      await db.transaction(async (tx) => {
        const row = await lockRow(tx, input.id);
        if (row.status !== "failed" || row.channel === "in_app") throw new ServiceError("operation_conflict", "Only a failed message can be sent again.");
        await assertCanSend(tx, row.channel as ExternalChannel);
        await tx.update(notification).set({ status: "queued", error: null }).where(eq(notification.id, row.id));
        await writeAudit(tx, { actor: input.actor, action: "notification.retry", entityType: "notification", entityId: row.id, before: { status: row.status, error: row.error }, after: { status: "queued" } });
      });
    },

    /** An operator's answer for a message whose outcome is unknown, after checking the provider's records. */
    async resolve(input: { actor: string; id: string; outcome: "sent" | "not_delivered"; attempt: number }): Promise<void> {
      await allow(input.actor);
      await db.transaction(async (tx) => {
        const row = await lockRow(tx, input.id);
        if (row.status !== "unconfirmed") throw new ServiceError("operation_conflict", "This message no longer has an unknown outcome.");
        // The answer is about one attempt. Since then the message may have been sent again and lost its answer again.
        if (row.attempts !== input.attempt) throw new ServiceError("operation_conflict", "This message has been sent again since you opened it. Open it again and check the latest attempt.");
        const set = input.outcome === "sent" ? { status: "sent", sentAt: now(), error: null } : { status: "failed", error: "confirmed not delivered by an operator" };
        await tx.update(notification).set(set).where(eq(notification.id, row.id));
        await writeAudit(tx, { actor: input.actor, action: "notification.resolve", entityType: "notification", entityId: row.id, before: { status: row.status, error: row.error }, after: { status: set.status, outcome: input.outcome, attempt: input.attempt } });
      });
    },

    async channels(input: { actor: string }) {
      await allow(input.actor);
      return db.transaction(async (tx) => {
        const org = await loadOrganization(tx);
        const rows = await tx.select().from(notificationChannel).where(eq(notificationChannel.organizationId, org.id));
        return EXTERNAL_CHANNELS.map((channel) => ({
          channel,
          moduleOn: moduleEnabled(org.enabledModules, MODULE_OF[channel]),
          available: available[channel],
          enabled: rows.some((r) => r.channel === channel && r.isEnabled),
        }));
      }, SNAPSHOT);
    },

    /** Switching on needs a provider and the module; switching off is always allowed. */
    async setChannel(input: { actor: string; channel: ExternalChannel; enabled: boolean }): Promise<void> {
      await allow(input.actor);
      await db.transaction(async (tx) => {
        const org = await loadOrganization(tx);
        if (input.enabled) {
          if (!available[input.channel]) throw new ServiceError("operation_conflict", "This channel has no provider configured.");
          await requireModule(tx, MODULE_OF[input.channel]);
        }
        const [before] = await tx.select().from(notificationChannel).where(and(eq(notificationChannel.organizationId, org.id), eq(notificationChannel.channel, input.channel))).for("update");
        if ((before?.isEnabled ?? false) === input.enabled) return;
        const [row] = await tx
          .insert(notificationChannel)
          .values({ organizationId: org.id, channel: input.channel, provider: input.channel === "sms" ? "text.lk" : null, isEnabled: input.enabled })
          .onConflictDoUpdate({ target: [notificationChannel.organizationId, notificationChannel.channel], set: { isEnabled: input.enabled } })
          .returning();
        await writeAudit(tx, { actor: input.actor, action: "notification_channel.update", entityType: "notification_channel", entityId: row!.id, before: { channel: input.channel, enabled: !input.enabled }, after: { channel: input.channel, enabled: input.enabled } });
      });
    },

    /** Every template that can be used: each sent event on each external channel, with the built-in wording where none is saved. */
    async templates(input: { actor: string }) {
      await allow(input.actor);
      return db.transaction(async (tx) => {
        const org = await loadOrganization(tx);
        const rows = await tx.select().from(notificationTemplate).where(eq(notificationTemplate.organizationId, org.id));
        return SENT_EVENT_NAMES.flatMap((event) =>
          EXTERNAL_CHANNELS.map((channel) => {
            const saved = rows.find((r) => r.event === event && r.channel === channel);
            const fallback = composeFallback(event);
            const subject = channel === "sms" ? null : (saved?.subject ?? fallback.subject);
            const body = saved?.body ?? fallback.body;
            return {
              event,
              channel,
              subject,
              body,
              defaultSubject: channel === "sms" ? null : fallback.subject,
              defaultBody: fallback.body,
              custom: body !== fallback.body || (channel !== "sms" && subject !== fallback.subject),
              placeholders: [...SENT_EVENTS[event]],
            };
          }),
        );
      }, SNAPSHOT);
    },

    async saveTemplate(input: { actor: string; event: SentEvent; channel: ExternalChannel; subject?: string | null; body: string }): Promise<void> {
      await allow(input.actor);
      const body = input.body.trim();
      const subject = input.channel === "sms" ? null : (input.subject?.trim() ?? "");
      if (!body || body.length > 1000) throw new ServiceError("invalid_input", "The message needs 1 to 1000 characters.");
      if (subject !== null && (!subject || subject.length > 200)) throw new ServiceError("invalid_input", "The subject needs 1 to 200 characters.");
      const known: readonly string[] = SENT_EVENTS[input.event];
      const unknown = [...`${subject ?? ""} ${body}`.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]!).find((name) => !known.includes(camelPlaceholder(name)));
      // An unknown placeholder would be sent as nothing.
      if (unknown !== undefined) throw new ServiceError("invalid_input", `{{${unknown}}} is not a placeholder of this message.`);
      await db.transaction(async (tx) => {
        const org = await loadOrganization(tx);
        const where = and(eq(notificationTemplate.organizationId, org.id), eq(notificationTemplate.event, input.event), eq(notificationTemplate.channel, input.channel));
        const [before] = await tx.select().from(notificationTemplate).where(where).for("update");
        const [row] = await tx
          .insert(notificationTemplate)
          .values({ organizationId: org.id, event: input.event, channel: input.channel, subject, body })
          .onConflictDoUpdate({ target: [notificationTemplate.organizationId, notificationTemplate.event, notificationTemplate.channel], set: { subject, body } })
          .returning();
        await writeAudit(tx, {
          actor: input.actor,
          action: "notification_template.update",
          entityType: "notification_template",
          entityId: row!.id,
          before: before ? { subject: before.subject, body: before.body } : null,
          after: { event: input.event, channel: input.channel, subject, body },
        });
      });
    },
  };
}

/** The built-in wording of an event, placeholders left in. */
function composeFallback(event: SentEvent) {
  return composeMessage(event, Object.fromEntries(SENT_EVENTS[event].map((p) => [p, `{{${p}}}`])));
}

export type NotificationAdminService = ReturnType<typeof createNotificationAdminService>;
