/** The admin Notifications screen: who may use it, the delivery log, retry and resolve, the SMS switch and templates. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createNotificationAdminService, createNotificationService, ProviderOutcomeUnknown, queueNotifications } from "../src";
import { loadOrganization } from "../src/lookups";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const at = new Date("2026-11-16T10:00:00Z");
const admin = createNotificationAdminService(db, { now: () => at, smsConfigured: true });
const unconfigured = createNotificationAdminService(db, { now: () => at });
const acl = createAccessControlService(db);
let n = 0;
const newUser = (name = "", phone: string | null = null) => id(`INSERT INTO "user" (email, name, phone, status) VALUES ($1, $2, $3, 'active')`, [`n${++n}@example.com`, name, phone]);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
await q(`INSERT INTO role (name, description) VALUES ('notify_branch', 'custom')`);
await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'notify_branch' AND p.code = 'notifications.manage'`);
const branchOnly = await newUser();
await acl.assignRole({ userId: branchOnly, roleName: "notify_branch", branchId: b1, actor: root });
const setModules = (m: Record<string, boolean>) => q(`UPDATE organization SET enabled_modules = $1::jsonb`, [JSON.stringify(m)]);
await setModules({ sms: true, email: true, web_push: true });

const nimal = await newUser("Nimal", "+94771234567");
const kamala = await newUser("Kamala", "+94770000000");
let k = 0;
const row = async (o: { user?: string; channel?: string; status: string; event?: string; error?: string | null; at?: string; payload?: unknown; template?: string }) =>
  id(
    `INSERT INTO notification (user_id, channel, event, event_key, payload, status, error, created_at, sent_at, claimed_until, template_id) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11)`,
    [o.user ?? nimal, o.channel ?? "sms", o.event ?? "installment_due", `key-${++k}`, JSON.stringify(o.payload ?? { studentName: "Sahan", amountDue: "500.00", dueDate: "2026-11-20" }), o.status,
      o.error ?? (o.status === "failed" || o.status === "unconfirmed" ? "gateway said no" : null), o.at ?? `2026-11-0${(k % 9) + 1}T00:00:00Z`, o.status === "sent" ? at.toISOString() : null, o.status === "sending" ? at.toISOString() : null, o.template ?? null],
  );
const statusOf = async (x: string) => (await q(`SELECT status, error FROM notification WHERE id = $1`, [x]))[0]!;

describe("access", () => {
  test("needs notifications.manage in all branches", async () => {
    const target = await row({ status: "failed" });
    for (const actor of [branchOnly, nimal]) {
      await fails("forbidden", () => admin.list({ actor }));
      await fails("forbidden", () => admin.channels({ actor }));
      await fails("forbidden", () => admin.templates({ actor }));
      await fails("forbidden", () => admin.retry({ actor, id: target }));
      await fails("forbidden", () => admin.resolve({ actor, id: target, outcome: "sent", attempt: 0 }));
      await fails("forbidden", () => admin.setChannel({ actor, channel: "sms", enabled: true }));
      await fails("forbidden", () => admin.saveTemplate({ actor, event: "installment_due", channel: "sms", body: "x" }));
    }
    await q(`DELETE FROM notification`);
  });
});

describe("delivery log", () => {
  test("rows, filters, search, summary and order", async () => {
    const tpl = await id(`INSERT INTO notification_template (organization_id, event, channel, body) VALUES ((SELECT id FROM organization), 'installment_due', 'sms', 'Pay {{amountDue}} now')`);
    const a = await row({ status: "failed", at: "2026-11-01T00:00:00Z", template: tpl });
    const b = await row({ status: "unconfirmed", user: kamala, at: "2026-11-02T00:00:00Z" });
    const c = await row({ status: "queued", channel: "email", at: "2026-11-03T00:00:00Z" });
    const d = await row({ status: "sent", channel: "in_app", at: "2026-11-04T00:00:00Z", event: "exam_published", payload: { examTitle: "Term 100% test" } });
    const e = await row({ status: "sending", at: "2026-11-05T00:00:00Z" });
    const ids = async (f: Partial<Parameters<typeof admin.list>[0]> = {}) => (await admin.list({ actor: root, ...f })).notifications.map((x) => x.id);
    eq(await ids(), [e, d, c, b, a]);
    const all = await admin.list({ actor: root });
    eq(all.summary, { total: 5, waiting: 2, failed: 1, unconfirmed: 1 });
    eq(all.timezone, (await q(`SELECT timezone FROM organization`))[0]!.timezone);
    const byId = (x: string) => all.notifications.find((r) => r.id === x)!;
    eq([byId(a).recipient, byId(a).address, byId(a).message.body, byId(a).error], ["Nimal", "+94771234567", "Pay 500.00 now", "gateway said no"]);
    eq(byId(c).address, (await q(`SELECT email FROM "user" WHERE id = $1`, [nimal]))[0]!.email);
    eq(byId(d).address, null);
    eq(byId(b).message.body, "Payment of 500.00 for Sahan is due on 2026-11-20.");
    eq(await ids({ status: "failed" }), [a]);
    eq(await ids({ channel: "email" }), [c]);
    eq(await ids({ event: "exam_published" }), [d]);
    eq(await ids({ search: "kamala" }), [b]);
    eq(await ids({ search: "770000000" }), [b]);
    eq(await ids({ search: "@example.com", channel: "email" }), [c]);
    eq(await ids({ search: "gateway said" }), [b, a]);
    eq(await ids({ search: "100%" }), [d]);
    eq(await ids({ search: "%" }), [d]);
    eq(await ids({ search: String(byId(c).eventKey) }), [c]);
    const filtered = await admin.list({ actor: root, status: "failed" });
    eq([filtered.total, filtered.summary.total], [1, 5]);
    await q(`DELETE FROM notification`);
    await q(`DELETE FROM notification_template`);
  });

  test("an in-app message keeps the built-in wording, and pages neither repeat nor skip rows of one instant", async () => {
    const tpl = await id(`INSERT INTO notification_template (organization_id, event, channel, body) VALUES ((SELECT id FROM organization), 'installment_due', 'sms', 'Custom')`);
    await row({ status: "sent", channel: "in_app", template: tpl });
    eq((await admin.list({ actor: root })).notifications[0]!.message.body, "Payment of 500.00 for Sahan is due on 2026-11-20.");
    await q(`DELETE FROM notification`);
    await q(`DELETE FROM notification_template`);
    for (let i = 0; i < 8; i++) await row({ status: "queued", at: "2026-11-01T00:00:00Z" });
    const page = async (offset: number, limit = 3) => (await admin.list({ actor: root, offset, limit })).notifications.map((x) => x.id);
    const whole = await page(0, 100);
    eq(whole, [...whole].sort().reverse());
    eq([...(await page(0)), ...(await page(3)), ...(await page(6))], whole);
    await q(`DELETE FROM notification`);
  });
});

describe("channels", () => {
  test("SMS switches on only with a provider and the module; off is always allowed", async () => {
    eq(await admin.channels({ actor: root }), [
      { channel: "sms", moduleOn: true, available: true, enabled: false },
      { channel: "email", moduleOn: true, available: false, enabled: false },
      { channel: "push", moduleOn: true, available: false, enabled: false },
    ]);
    await fails("operation_conflict", () => unconfigured.setChannel({ actor: root, channel: "sms", enabled: true }));
    await fails("operation_conflict", () => admin.setChannel({ actor: root, channel: "email", enabled: true }));
    await fails("operation_conflict", () => admin.setChannel({ actor: root, channel: "push", enabled: true }));
    await setModules({ sms: false });
    await fails("module_disabled", () => admin.setChannel({ actor: root, channel: "sms", enabled: true }));
    await setModules({ sms: true, email: true, web_push: true });
    await admin.setChannel({ actor: root, channel: "sms", enabled: true });
    await admin.setChannel({ actor: root, channel: "sms", enabled: true });
    eq((await admin.channels({ actor: root }))[0]!.enabled, true);
    await unconfigured.setChannel({ actor: root, channel: "sms", enabled: false });
    await admin.setChannel({ actor: root, channel: "email", enabled: false });
    eq((await admin.channels({ actor: root }))[0]!.enabled, false);
    eq((await q(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'notification_channel.update'`))[0]!.n, 2);
  });
});

describe("repairs", () => {
  test("retry takes a failed external row only, and only while the channel can send", async () => {
    const failed = await row({ status: "failed" });
    await fails("operation_conflict", () => admin.retry({ actor: root, id: failed }));
    await admin.setChannel({ actor: root, channel: "sms", enabled: true });
    await fails("operation_conflict", () => unconfigured.retry({ actor: root, id: failed }));
    for (const status of ["queued", "sent", "unconfirmed"]) {
      const other = await row({ status });
      await fails("operation_conflict", () => admin.retry({ actor: root, id: other }));
      eq((await statusOf(other)).status, status);
    }
    const inApp = await row({ status: "failed", channel: "in_app" });
    await fails("operation_conflict", () => admin.retry({ actor: root, id: inApp }));
    // An in-app row is not a failed send at all, so it must not be reported as a provider problem.
    const refusal = await admin.retry({ actor: root, id: inApp }).then(() => "", (e: Error) => e.message);
    eq(refusal, "Only a failed message can be sent again.");
    await fails("not_found", () => admin.retry({ actor: root, id: root }));
    await admin.retry({ actor: root, id: failed });
    eq([(await statusOf(failed)).status, (await statusOf(failed)).error], ["queued", null]);
    eq((await q(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'notification.retry' AND entity_id = $1`, [failed]))[0]!.n, 1);
    await q(`DELETE FROM notification`);
  });

  test("resolve settles an unknown outcome once", async () => {
    const x = await row({ status: "unconfirmed" });
    const y = await row({ status: "unconfirmed" });
    await admin.resolve({ actor: root, id: x, outcome: "sent", attempt: 0 });
    await admin.resolve({ actor: root, id: y, outcome: "not_delivered", attempt: 0 });
    eq((await q(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'notification.resolve' AND entity_id = $1`, [x]))[0]!.n, 1);
    eq([(await statusOf(x)).status, (await statusOf(x)).error], ["sent", null]);
    eq([(await statusOf(y)).status, (await statusOf(y)).error], ["failed", "confirmed not delivered by an operator"]);
    await fails("operation_conflict", () => admin.resolve({ actor: root, id: x, outcome: "not_delivered", attempt: 0 }));
    eq((await statusOf(x)).status, "sent");
    await fails("operation_conflict", async () => admin.resolve({ actor: root, id: await row({ status: "queued" }), outcome: "sent", attempt: 0 }));
    await q(`DELETE FROM notification`);
  });
});

describe("templates", () => {
  test("lists each sent event per channel, saves, validates and is used by the dispatcher", async () => {
    const before = await admin.templates({ actor: root });
    eq(before.length, 12);
    const sms = (list: typeof before) => list.find((t) => t.event === "installment_due" && t.channel === "sms")!;
    eq([sms(before).subject, sms(before).body, sms(before).custom], [null, "Payment of {{amountDue}} for {{studentName}} is due on {{dueDate}}.", false]);
    for (const bad of [{ body: " " }, { body: "x".repeat(1001) }, { body: "Hi {{name}}" }, { body: "{{ amount due }}" }]) {
      await fails("invalid_input", () => admin.saveTemplate({ actor: root, event: "installment_due", channel: "sms", ...bad }));
    }
    await fails("invalid_input", () => admin.saveTemplate({ actor: root, event: "installment_due", channel: "email", body: "x" }));
    await fails("invalid_input", () => admin.saveTemplate({ actor: root, event: "installment_due", channel: "email", subject: "x".repeat(201), body: "x" }));
    await fails("invalid_input", () => admin.saveTemplate({ actor: root, event: "installment_due", channel: "email", subject: "{{nope}}", body: "x" }));

    await admin.saveTemplate({ actor: root, event: "installment_due", channel: "sms", subject: "ignored", body: " Pay {{ amountDue }} please " });
    const after = await admin.templates({ actor: root });
    eq([sms(after).subject, sms(after).body, sms(after).custom], [null, "Pay {{ amountDue }} please", true]);
    await admin.saveTemplate({ actor: root, event: "installment_due", channel: "email", subject: "Fees", body: sms(before).body });
    const email = (await admin.templates({ actor: root })).find((t) => t.event === "installment_due" && t.channel === "email")!;
    eq([email.subject, email.custom], ["Fees", true]);

    await admin.setChannel({ actor: root, channel: "sms", enabled: true });
    await db.transaction(async (tx) => queueNotifications(tx, await loadOrganization(tx), { event: "installment_due", userIds: [nimal], items: [{ eventKey: "send-me", payload: { amountDue: "9.00" } }], at }));
    const sent: string[] = [];
    await createNotificationService(db, { now: () => at, providers: { sms: async (m) => void sent.push(m.body) } }).dispatchQueued();
    eq(sent, ["Pay 9.00 please"]);

    await admin.saveTemplate({ actor: root, event: "installment_due", channel: "sms", body: sms(before).defaultBody });
    eq(sms(await admin.templates({ actor: root })).custom, false);
    eq((await q(`SELECT count(*)::int AS n FROM notification_template`))[0]!.n, 2);
  });
});

describe("exam times", () => {
  test("are worded in the organization's time zone in the log, the inbox and the message sent", async () => {
    await q(`DELETE FROM notification`);
    await q(`DELETE FROM notification_template`);
    await q(`UPDATE organization SET timezone = 'Asia/Tokyo'`);
    await setModules({ sms: true });
    await q(`INSERT INTO notification_channel (organization_id, channel, is_enabled) VALUES ((SELECT id FROM organization), 'sms', true) ON CONFLICT (organization_id, channel) DO UPDATE SET is_enabled = true`);
    const payload = { examTitle: "Term test", opensAt: "2026-11-20T03:30:00.000Z", closesAt: "2026-11-20T05:30:00.000Z", examDate: null };
    const worded = "Term test is open from 20 Nov 2026, 12:30 pm to 20 Nov 2026, 2:30 pm.";
    const inApp = await row({ status: "sent", channel: "in_app", event: "exam_published", payload });
    await row({ status: "queued", channel: "sms", event: "exam_published", payload });

    eq((await admin.list({ actor: root, channel: "in_app" })).notifications.map((r) => [r.id, r.message.body]), [[inApp, worded]]);
    const texts: string[] = [];
    const service = createNotificationService(db, { now: () => at, providers: { sms: async (m) => void texts.push(m.body) } });
    eq((await service.listInApp({ userId: nimal })).map((r) => r.message.body), [worded]);
    await service.dispatchQueued();
    eq(texts, [worded]);
  });
});

describe("attempts", () => {
  test("a claim counts an attempt and keeps what was handed to the provider; an answer about an earlier attempt is refused", async () => {
    await q(`DELETE FROM notification`);
    await q(`DELETE FROM notification_template`);
    await setModules({ sms: true });
    const target = await row({ status: "queued" });
    const lost: string[] = [];
    let clock = at.getTime();
    const service = createNotificationService(db, { now: () => new Date((clock += 1000)), providers: { sms: async (m) => { lost.push(m.body); throw new ProviderOutcomeUnknown("no answer"); } } });
    await service.dispatchQueued();
    const first = (await admin.list({ actor: root })).notifications[0]!;
    eq([first.status, first.attempts, first.attemptedTo, first.attemptedSubject, first.attemptedBody], ["unconfirmed", 1, "94771234567", null, lost[0]]);
    eq(first.attemptedAt instanceof Date, true);

    // Another operator settles it and sends it again, and the answer is lost again.
    await admin.resolve({ actor: root, id: target, outcome: "not_delivered", attempt: 1 });
    await admin.retry({ actor: root, id: target });
    await q(`UPDATE "user" SET phone = '0779999999' WHERE id = $1`, [nimal]);
    await service.dispatchQueued();
    for (const outcome of ["sent", "not_delivered"] as const) await fails("operation_conflict", () => admin.resolve({ actor: root, id: target, outcome, attempt: 1 }));
    eq((await statusOf(target)).status, "unconfirmed");
    const second = (await admin.list({ actor: root })).notifications[0]!;
    eq([second.attempts, second.attemptedTo], [2, "94779999999"]);
    await admin.resolve({ actor: root, id: target, outcome: "sent", attempt: 2 });
    eq((await statusOf(target)).status, "sent");

    // A later attempt that never reaches the provider must not show the earlier one's details.
    await q(`UPDATE notification SET status = 'queued', sent_at = NULL WHERE id = $1`, [target]);
    await q(`UPDATE "user" SET phone = NULL WHERE id = $1`, [nimal]);
    await service.dispatchQueued();
    const third = (await admin.list({ actor: root })).notifications[0]!;
    eq([third.status, third.attempts, third.attemptedAt, third.attemptedTo, third.attemptedBody], ["failed", 3, null, null, null]);
    await q(`UPDATE "user" SET phone = '+94771234567' WHERE id = $1`, [nimal]);
  });

  test("a saved template accepts the snake_case spelling", async () => {
    await admin.saveTemplate({ actor: root, event: "installment_due", channel: "sms", body: "Pay {{amount_due}} for {{ student_name }}" });
    await fails("invalid_input", () => admin.saveTemplate({ actor: root, event: "installment_due", channel: "sms", body: "{{student_nam}}" }));
  });

  test("a claim that is gone before the send sends nothing", async () => {
    await q(`DELETE FROM notification`);
    const target = await row({ status: "queued" });
    let sent = 0;
    // The trigger refuses the write made just before the provider call, as when the row is no longer this dispatcher's.
    const service = createNotificationService(db, { now: () => at, providers: { sms: async () => void sent++ } });
    await q(`CREATE FUNCTION lose_claim() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'sending' AND NEW.attempted_at IS NOT NULL THEN RETURN NULL; END IF; RETURN NEW; END $$`);
    await q(`CREATE TRIGGER lose_claim BEFORE UPDATE ON notification FOR EACH ROW EXECUTE FUNCTION lose_claim()`);
    await service.dispatchQueued();
    await q(`DROP TRIGGER lose_claim ON notification`);
    await q(`DROP FUNCTION lose_claim()`);
    eq([sent, (await statusOf(target)).status], [0, "failed"]);
  });

  test("email keeps its address, subject and wording; push keeps the wording and no address", async () => {
    await q(`DELETE FROM notification`);
    await setModules({ sms: true, email: true, web_push: true });
    for (const channel of ["email", "push"]) await q(`INSERT INTO notification_channel (organization_id, channel, is_enabled) VALUES ((SELECT id FROM organization), $1, true) ON CONFLICT (organization_id, channel) DO UPDATE SET is_enabled = true`, [channel]);
    await q(`INSERT INTO push_subscription (user_id, endpoint, p256dh_key, auth_key) VALUES ($1, 'https://push.example/1', 'k', 'a')`, [nimal]);
    const mail = await row({ status: "queued", channel: "email" });
    const push = await row({ status: "queued", channel: "push" });
    const service = createNotificationService(db, { now: () => at, providers: { email: async () => {}, push: async () => {} } });
    await service.dispatchQueued();
    const rows = (await admin.list({ actor: root })).notifications;
    const of = (x: string) => rows.find((r) => r.id === x)!;
    const address = (await q(`SELECT email FROM "user" WHERE id = $1`, [nimal]))[0]!.email;
    const body = "Payment of 500.00 for Sahan is due on 2026-11-20.";
    eq([of(mail).attemptedTo, of(mail).attemptedSubject, of(mail).attemptedBody], [address, "Payment due soon", body]);
    eq([of(push).attemptedTo, of(push).attemptedSubject, of(push).attemptedBody, of(push).attemptedAt instanceof Date], [null, "Payment due soon", body, true]);
  });
});
