import { sql } from "drizzle-orm";
import { integer,
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { course } from "./academics";
import { branch, organization, user } from "./core";
import { lecturer, student } from "./people";
import { createdAt, oneOf, pk, tstz } from "./helpers";

export const NOTIFICATION_CHANNELS = ["email", "sms", "push", "in_app"] as const;
export const NOTIFICATION_EVENTS = [
  "payment_submitted",
  "payment_verified",
  "payment_rejected",
  "receipt_issued",
  "installment_due",
  "installment_overdue",
  "attendance_marked",
  "class_reminder",
  "class_cancelled",
  "exam_published",
  "notice",
] as const;
/**
 * `failed` means the provider answered with a refusal, or nothing was sent at all: sending again cannot duplicate it. `unconfirmed` means the call timed out or
 * was cut off, so the provider may still have accepted the message; it is not retried by `retryFailed`.
 */
export const NOTIFICATION_STATUSES = ["queued", "sending", "sent", "failed", "unconfirmed"] as const;

/**
 * Per-buyer channel switches (J1). In-app is always available. A disabled external channel creates
 * no notification rows and no send attempts, which the application enforces.
 */
export const notificationChannel = pgTable(
  "notification_channel",
  {
    id: pk(),
    organizationId: uuid("organization_id")
      .notNull()
      .references((): AnyPgColumn => organization.id),
    channel: text("channel").notNull(),
    /** smtp, resend, text.lk, web push ... */
    provider: text("provider"),
    isEnabled: boolean("is_enabled").notNull().default(false),
    /** Sender id, keys. Keep secrets in environment variables where possible. */
    config: jsonb("config"),
  },
  (t) => [
    unique("notification_channel_uq").on(t.organizationId, t.channel),
    oneOf("notification_channel_check", t.channel, NOTIFICATION_CHANNELS),
  ],
);

export const notificationTemplate = pgTable(
  "notification_template",
  {
    id: pk(),
    organizationId: uuid("organization_id")
      .notNull()
      .references((): AnyPgColumn => organization.id),
    event: text("event").notNull(),
    channel: text("channel").notNull(),
    subject: text("subject"),
    /** With placeholders, for example {{student_name}}. */
    body: text("body").notNull(),
  },
  (t) => [
    unique("notification_template_uq").on(t.organizationId, t.event, t.channel),
    oneOf("notification_template_event_check", t.event, NOTIFICATION_EVENTS),
    oneOf("notification_template_channel_check", t.channel, NOTIFICATION_CHANNELS),
  ],
);

/**
 * One row per (user, event_key, channel). event_key identifies the event and the thing that caused it (an invoice installment,
 * a payment, a session) so retrying the enqueue does not create a second row (J2). That is enqueue deduplication only: it does not stop a second send of the same
 * row (a provider can accept a message and the dispatcher still stop before it records `sent`; that row is left `sending` and becomes `unconfirmed` when its lease runs out, never `queued`, so it is not sent again by itself, and an operator settles it; and a row the provider rejected is marked `failed` and skipped by later dispatches until an operator calls `retryFailed`, so a message can also go out zero times). Two events with the same event_key therefore share one row per user and channel,
 * so a key must be unique per event (the installment reminder uses `due:<invoice>:<seq>`). read_at tracks in-app reads.
 */
export const notification = pgTable(
  "notification",
  {
    id: pk(),
    userId: uuid("user_id")
      .notNull()
      .references((): AnyPgColumn => user.id),
    templateId: uuid("template_id").references((): AnyPgColumn => notificationTemplate.id),
    channel: text("channel").notNull(),
    event: text("event").notNull(),
    eventKey: text("event_key").notNull(),
    payload: jsonb("payload"),
    status: text("status").notNull().default("queued"),
    /** Lease on a row being sent (status `sending`): the dispatcher that claimed it owns it until this time. An expired lease means the provider outcome is unknown. */
    claimedUntil: tstz("claimed_until"),
    /** How many times a dispatcher has claimed this row. An operator's answer for an unknown outcome names the attempt it was checked against. */
    attempts: integer("attempts").notNull().default(0),
    /**
     * What the latest attempt handed to the provider: when, where to (not for push) and the wording. All empty when that attempt never reached the call,
     * and on rows from before these were recorded.
     */
    attemptedAt: tstz("attempted_at"),
    attemptedTo: text("attempted_to"),
    attemptedSubject: text("attempted_subject"),
    attemptedBody: text("attempted_body"),
    sentAt: tstz("sent_at"),
    readAt: tstz("read_at"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [
    oneOf("notification_channel_value_check", t.channel, NOTIFICATION_CHANNELS),
    oneOf("notification_event_check", t.event, NOTIFICATION_EVENTS),
    oneOf("notification_status_check", t.status, NOTIFICATION_STATUSES),
    check("notification_sent_check", sql`${t.status} <> 'sent' OR ${t.sentAt} IS NOT NULL`),
    check("notification_failed_check", sql`${t.status} <> 'failed' OR ${t.error} IS NOT NULL`),
    check("notification_sending_check", sql`${t.status} <> 'sending' OR ${t.claimedUntil} IS NOT NULL`),
    check("notification_unconfirmed_check", sql`${t.status} <> 'unconfirmed' OR ${t.error} IS NOT NULL`),
    // J2
    uniqueIndex("notification_dedupe_uq").on(t.userId, t.eventKey, t.channel),
    index("notification_user_idx").on(t.userId, t.createdAt),
    index("notification_queue_idx").on(t.status).where(sql`${t.status} = 'queued'`),
    index("notification_sending_idx").on(t.claimedUntil).where(sql`${t.status} = 'sending'`),
  ],
);

export const pushSubscription = pgTable(
  "push_subscription",
  {
    id: pk(),
    userId: uuid("user_id")
      .notNull()
      .references((): AnyPgColumn => user.id),
    endpoint: text("endpoint").notNull().unique(),
    p256dhKey: text("p256dh_key").notNull(),
    authKey: text("auth_key").notNull(),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("push_subscription_user_idx").on(t.userId)],
);

/** Direct messages between users (student, parent, lecturer, staff). Who may message whom is application policy. */
export const messageThread = pgTable(
  "message_thread",
  {
    id: pk(),
    subject: text("subject").notNull(),
    /** Optional context. */
    courseId: uuid("course_id").references((): AnyPgColumn => course.id),
    /**
     * Set on a family's conversation with a branch office. Staff who may answer family messages in that branch read it, whether or not
     * they are participants. Null for conversations only the participants see.
     */
    officeBranchId: uuid("office_branch_id").references((): AnyPgColumn => branch.id),
    /**
     * Set on a family's conversation with a teacher (with `course_id`, the course it began in). Only that teacher, the family member who
     * started it and, for a student's, their parents to read, ever see it.
     */
    lecturerId: uuid("lecturer_id").references((): AnyPgColumn => lecturer.id),
    /** The child a family conversation (with an office or a teacher) is about. */
    studentId: uuid("student_id").references((): AnyPgColumn => student.id),
    createdBy: uuid("created_by")
      .notNull()
      .references((): AnyPgColumn => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    check("message_thread_subject_check", sql`length(btrim(${t.subject})) > 0`),
    check("message_thread_one_family_side_check", sql`${t.officeBranchId} IS NULL OR ${t.lecturerId} IS NULL`),
    check("message_thread_family_student_check", sql`(${t.studentId} IS NULL) = (${t.officeBranchId} IS NULL AND ${t.lecturerId} IS NULL)`),
    check("message_thread_teacher_course_check", sql`${t.lecturerId} IS NULL OR ${t.courseId} IS NOT NULL`),
    index("message_thread_lecturer_idx").on(t.lecturerId).where(sql`${t.lecturerId} IS NOT NULL`),
    index("message_thread_student_idx").on(t.studentId).where(sql`${t.studentId} IS NOT NULL`),
    index("message_thread_office_idx").on(t.officeBranchId).where(sql`${t.officeBranchId} IS NOT NULL`),
    index("message_thread_creator_idx").on(t.createdBy),
  ],
);

export const threadParticipant = pgTable(
  "thread_participant",
  {
    threadId: uuid("thread_id")
      .notNull()
      .references((): AnyPgColumn => messageThread.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references((): AnyPgColumn => user.id),
    lastReadAt: tstz("last_read_at"),
  },
  (t) => [primaryKey({ name: "thread_participant_pk", columns: [t.threadId, t.userId] }), index("thread_participant_user_idx").on(t.userId)],
);

export const message = pgTable(
  "message",
  {
    id: pk(),
    /** A thread owns its messages: deleting the thread deletes them (0015). Removing one participant who has posted is still refused. */
    threadId: uuid("thread_id")
      .notNull()
      .references((): AnyPgColumn => messageThread.id, { onDelete: "cascade" }),
    senderId: uuid("sender_id").notNull(),
    body: text("body").notNull(),
    sentAt: tstz("sent_at").notNull().defaultNow(),
  },
  (t) => [
    // Only participants can post.
    foreignKey({
      name: "message_sender_participant_fk",
      columns: [t.threadId, t.senderId],
      foreignColumns: [threadParticipant.threadId, threadParticipant.userId],
    }),
    check("message_body_check", sql`length(btrim(${t.body})) > 0`),
    index("message_thread_idx").on(t.threadId, t.sentAt),
  ],
);
