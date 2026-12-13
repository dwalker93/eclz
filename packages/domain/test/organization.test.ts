/**
 * Organization settings, read only: who may read them and what they never contain.
 */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createOrganizationService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const acl = createAccessControlService(db);
const organization = createOrganizationService(db);
const newUser = (status = "active") => id(`INSERT INTO "user" (email, status) VALUES ($1, $2)`, [`u${Math.random().toString(36).slice(2)}@example.com`, status]);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const home = String((await q(`SELECT id FROM branch WHERE is_default`))[0]!.id);

describe("reading", () => {
  test("any active staff member reads the settings, an all-branches one and a branch one alike", async () => {
    await q(`UPDATE organization SET timezone = 'Asia/Dubai', guardian_required_below_age = 14`);
    const counselor = await newUser();
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: home, actor: root });
    for (const actor of [root, counselor]) {
      const o = await organization.get({ actor });
      eq([o.timezone, o.guardianRequiredBelowAge, o.currency], ["Asia/Dubai", 14, "LKR"]);
    }
  });

  test("it says whether the caller may change the settings: a root administrator yes, branch staff no", async () => {
    const counselor = await newUser();
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: home, actor: root });
    eq((await organization.get({ actor: root })).canUpdate, true);
    eq((await organization.get({ actor: counselor })).canUpdate, false);
  });

  test("a user with no staff role, a lecturer-only account and a disabled staff member are refused", async () => {
    await fails("forbidden", async () => organization.get({ actor: await newUser() }));

    await q(`UPDATE organization SET enabled_modules = '{"lecturer_portal": true}'::jsonb`);
    const lec = await newUser();
    await q(`INSERT INTO lecturer (user_id, full_name, portal_enabled) VALUES ($1, 'Only Lecturer', true)`, [lec]);
    await acl.assignRole({ userId: lec, roleName: "lecturer", actor: root });
    await fails("forbidden", () => organization.get({ actor: lec }));

    const gone = await newUser();
    await acl.assignRole({ userId: gone, roleName: "student_counselor", branchId: home, actor: root });
    await organization.get({ actor: gone });
    await q(`UPDATE "user" SET status = 'disabled' WHERE id = $1`, [gone]);
    await fails("forbidden", () => organization.get({ actor: gone }));
  });
});

describe("what it holds", () => {
  test("the signing key reference never leaves; only whether one is set", async () => {
    await q(`UPDATE organization SET signing_key_ref = NULL`);
    const none = await organization.get({ actor: root });
    eq(none.signingKeyConfigured, false);
    await q(`UPDATE organization SET signing_key_ref = 'secret-ref-123'`);
    const set = await organization.get({ actor: root });
    eq(set.signingKeyConfigured, true);
    eq(JSON.stringify(set).includes("secret-ref-123"), false, "the reference is not in the answer");
    eq("signingKeyRef" in set, false);
  });
});
