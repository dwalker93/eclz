/** Audit log reads for the admin Audit Log screen: the list and its filters, the facets and one entry with its secrets masked. */
import { afterAll, describe, test } from "bun:test";
import { createAuditAdminService, isSecretField, maskSecrets, AUDIT_MASK } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'Asia/Colombo'`);
const reads = createAuditAdminService(db);
const sam = await id(`INSERT INTO "user" (email, name) VALUES ('sam@example.com', 'Sam Staff')`);
const nameless = await id(`INSERT INTO "user" (email, name) VALUES ('zed@example.com', '')`);
const studentId = "11111111-1111-4111-8111-111111111111";

const add = (o: { actor: string | null; action: string; type?: string; entity?: string; reason?: string; at: string; before?: unknown; after?: unknown }) =>
  id(
    `INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, reason, created_at, before_data, after_data) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
    [o.actor, o.action, o.type ?? "student", o.entity ?? null, o.reason ?? null, o.at, o.before ? JSON.stringify(o.before) : null, o.after ? JSON.stringify(o.after) : null],
  );

// Colombo is UTC+05:30: 18:29Z on the 9th is still the 9th there, 18:30Z is already the 10th.
const lateNinth = await add({ actor: sam, action: "student.update", entity: studentId, at: "2027-03-09T18:29:59Z", reason: "Corrected 100% of the spelling" });
const earlyTenth = await add({ actor: nameless, action: "payment.verified", type: "payment", at: "2027-03-09T18:30:00Z" });
const lateTenth = await add({ actor: null, action: "invoice.cancel", type: "invoice", at: "2027-03-10T18:29:59Z" });
const eleventh = await add({
  actor: sam,
  action: "user.password_reset",
  type: "user",
  at: "2027-03-10T18:30:00Z",
  before: { passwordHash: "abc", mustChangePassword: false },
  after: { temporaryPassword: "hunter2", mustChangePassword: true, nested: [{ apiKey: "k", passMark: 40, resetToken: null }] },
});

const ids = async (f: Parameters<typeof reads.list>[0]) => (await reads.list(f)).entries.map((e) => e.id);

describe("list", () => {
  test("newest first, with the actor's name (email when unnamed, none for the system), and no before or after data", async () => {
    const r = await reads.list({});
    eq(r.total, 4);
    eq(r.entries.map((e) => e.id), [eleventh, lateTenth, earlyTenth, lateNinth]);
    eq(r.entries.map((e) => [e.actorUserId, e.actorName]), [[sam, "Sam Staff"], [null, ""], [nameless, "zed@example.com"], [sam, "Sam Staff"]]);
    eq(r.entries.some((e) => "before" in e || "after" in e), false);
  });

  test("pages keep a stable order, also between entries of one instant", async () => {
    const at = "2027-01-01T00:00:00Z";
    // Eight, so that an unsettled order cannot match by luck.
    const same: string[] = [];
    for (let i = 0; i < 8; i++) same.push(await add({ actor: sam, action: "tie", at }));
    const pages = [];
    for (let offset = 0; offset < 8; offset++) pages.push(...(await ids({ action: "tie", limit: 1, offset })));
    eq(pages, [...same].sort().reverse());
    eq((await reads.list({ action: "tie", limit: 1, offset: 20 })).total, 8);
  });

  test("dates are whole days in the organization's timezone, both ends included", async () => {
    eq(await ids({ from: "2027-03-10", to: "2027-03-10" }), [lateTenth, earlyTenth]);
    eq(await ids({ from: "2027-03-11" }), [eleventh]);
    eq((await ids({ to: "2027-03-09" })).includes(lateNinth), true);
    eq((await ids({ to: "2027-03-09" })).includes(earlyTenth), false);
    await fails("invalid_input", () => reads.list({ from: "2027-02-30" }));
    await fails("invalid_input", () => reads.list({ to: "soon" }));
  });

  test("actor (a person or the system), action and record type narrow it", async () => {
    eq(await ids({ actor: "system" }), [lateTenth]);
    eq(await ids({ actor: nameless }), [earlyTenth]);
    eq(await ids({ action: "payment.verified" }), [earlyTenth]);
    eq(await ids({ entityType: "invoice" }), [lateTenth]);
    eq(await ids({ actor: sam, entityType: "user" }), [eleventh]);
  });

  test("search reads actor name, action, type, reason or an exact record or entry id, and takes % and _ literally", async () => {
    eq(await ids({ search: "zed@" }), [earlyTenth]);
    eq(await ids({ search: "PASSWORD_res" }), [eleventh]);
    eq(await ids({ search: "invoi" }), [lateTenth]);
    eq(await ids({ search: "100% of" }), [lateNinth]);
    eq(await ids({ search: "100%x" }), []);
    eq(await ids({ search: "p_yment" }), [], "an underscore is not a wildcard");
    eq(await ids({ search: ` ${studentId.toUpperCase()} ` }), [lateNinth]);
    eq(await ids({ search: eleventh }), [eleventh]);
    eq(await ids({ search: "hunter2" }), [], "the data is not searched");
  });
});

describe("facets and one entry", () => {
  test("offer only what exists, count the system's entries, and give today in the organization's timezone", async () => {
    const f = await reads.facets({ now: new Date("2027-03-10T19:00:00Z") });
    eq(f.actors, [{ id: sam, name: "Sam Staff" }, { id: nameless, name: "zed@example.com" }]);
    eq(f.actions, ["invoice.cancel", "payment.verified", "student.update", "tie", "user.password_reset"]);
    eq(f.entityTypes, ["invoice", "payment", "student", "user"]);
    eq([f.total, f.system, f.timezone, f.today], [12, 1, "Asia/Colombo", "2027-03-11"]);
  });

  test("an entry comes with its data, secrets masked at any depth", async () => {
    const e = await reads.entry({ id: eleventh });
    eq([e.action, e.actorName], ["user.password_reset", "Sam Staff"]);
    eq(e.before, { passwordHash: AUDIT_MASK, mustChangePassword: false });
    eq(JSON.stringify(e.after).includes("hunter2"), false);
    const after = e.after as { temporaryPassword: string; mustChangePassword: boolean; nested: Record<string, unknown>[] };
    eq([after.temporaryPassword, after.mustChangePassword], [AUDIT_MASK, true]);
    eq([after.nested[0]!.apiKey, after.nested[0]!.passMark, after.nested[0]!.resetToken], [AUDIT_MASK, 40, null]);
    await fails("not_found", () => reads.entry({ id: studentId }));
  });

  test("which field names are secret goes by their words", () => {
    for (const k of ["password", "passwordhash", "newPassword", "totp_secret", "apiKey", "apikey", "idToken", "signature", "cardNumber", "nic", "NICNumber", "cvv", "otp", "pin", "recoveryCodes"])
      eq(isSecretField(k), true, k);
    for (const k of ["passMark", "passed", "technician", "cardinality", "keyword", "shipping", "phone", "address", "email", "paymentReference", "status"]) eq(isSecretField(k), false, k);
    eq(maskSecrets([1, "a", null]), [1, "a", null]);
  });
});
