/** What the Integrations screen is told: who may ask, and the SMS facts it counts. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createIntegrationService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const at = new Date("2027-03-20T12:00:00Z");
const service = createIntegrationService(db, { now: () => at, smsConfigured: true, jobsConfigured: true });
const bare = createIntegrationService(db, { now: () => at });
const acl = createAccessControlService(db);
let n = 0;
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`i${++n}@example.com`]);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
await q(`INSERT INTO role (name, description) VALUES ('org_editor', 'custom')`);
await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'org_editor' AND p.code = 'organization.update'`);
const branchOnly = await newUser();
await acl.assignRole({ userId: branchOnly, roleName: "org_editor", branchId: b1, actor: root });
const nobody = await newUser();

let k = 0;
const message = (channel: string, status: string, created: string, sent: string | null = null, attempted: string | null = null) =>
  q(`INSERT INTO notification (user_id, channel, event, event_key, payload, status, created_at, sent_at, attempted_at, error) VALUES ($1,$2,'installment_due',$3,'{}'::jsonb,$4,$5,$6,$7,$8)`,
    [root, channel, `k${++k}`, status, created, sent, attempted, status === "sent" ? null : "gateway said no"]);

describe("integration status", () => {
  test("needs organization.update for the whole organization", async () => {
    await fails("forbidden", () => service.status({ actor: nobody }));
    await fails("forbidden", () => service.status({ actor: branchOnly }));
    await fails("forbidden", () => service.allow({ actor: branchOnly }));
  });

  test("with nothing sent and nothing set", async () => {
    eq(await bare.status({ actor: root }), { sms: { configured: false, switchedOn: false, lastSentAt: null, failedRecently: 0, unconfirmed: 0 }, jobs: { configured: false } });
  });

  test("counts SMS only: the last one sent, failures of the last 7 days, and every unknown outcome", async () => {
    await message("sms", "sent", "2027-03-01T00:00:00Z", "2027-03-02T00:00:00Z");
    await message("sms", "sent", "2027-03-01T00:00:00Z", "2027-03-05T08:00:00Z");
    await message("email", "sent", "2027-03-19T00:00:00Z", "2027-03-19T00:00:00Z");
    await message("sms", "failed", "2027-03-19T00:00:00Z");
    await message("sms", "failed", "2027-03-01T00:00:00Z", null, "2027-03-18T00:00:00Z"); // queued long ago, tried this week
    await message("sms", "failed", "2027-03-01T00:00:00Z");
    await message("email", "failed", "2027-03-19T00:00:00Z");
    await message("sms", "unconfirmed", "2027-01-01T00:00:00Z");
    await message("email", "unconfirmed", "2027-03-19T00:00:00Z");
    const got = await service.status({ actor: root });
    eq(got.sms, { configured: true, switchedOn: false, lastSentAt: new Date("2027-03-05T08:00:00Z"), failedRecently: 2, unconfirmed: 1 });
    eq(got.jobs, { configured: true });
  });

  test("on only with both the module and the channel switched on", async () => {
    await q(`UPDATE organization SET enabled_modules = '{"sms": true}'`);
    eq((await service.status({ actor: root })).sms.switchedOn, false);
    await q(`INSERT INTO notification_channel (organization_id, channel, provider, is_enabled) VALUES ((SELECT id FROM organization), 'sms', 'text.lk', true)
             ON CONFLICT ON CONSTRAINT notification_channel_uq DO UPDATE SET is_enabled = true`);
    eq((await service.status({ actor: root })).sms.switchedOn, true);
    await q(`UPDATE organization SET enabled_modules = '{}'`);
    eq((await service.status({ actor: root })).sms.switchedOn, false);
  });
});
