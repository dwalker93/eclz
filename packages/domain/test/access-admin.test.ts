/**
 * The admin Users & Roles reads and the custom role writes: the users register and one user in full, the roles and the permission catalogue,
 * and creating, changing and deleting a custom role (built-in roles stay as they are). Audited under J3.
 */
import { afterAll, describe, test } from "bun:test";
import { authorize, createAccessAdminService, createAccessControlService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const acl = createAccessControlService(db);
const admin = createAccessAdminService(db);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
let n = 0;
const newUser = (extra: { name?: string; email?: string | null; username?: string; phone?: string; status?: string } = {}) =>
  id(`INSERT INTO "user" (name, email, username, phone, status) VALUES ($1,$2,$3,$4,$5)`, [
    extra.name ?? "",
    extra.email === undefined ? `x${++n}@example.com` : extra.email,
    extra.username ?? null,
    extra.phone ?? null,
    extra.status ?? "active",
  ]);

const boss = await newUser({ name: "Boss Bandara" });
await acl.assignRole({ userId: boss, roleName: "root_admin", actor: boss });
const counselor = await newUser({ name: "Chamari Counselor", phone: "0771110000" });
await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: b1, actor: boss });
await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: b2, actor: boss });
await acl.assignRole({ userId: counselor, roleName: "attendance_marker", actor: boss });
const lecUser = await newUser({ email: null, username: "silva.lec" });
await id(`INSERT INTO lecturer (user_id, full_name) VALUES ($1, 'Mr Silva Lecturer')`, [lecUser]);
const stuUser = await newUser({ email: null, username: "stu100", status: "disabled" });
await id(`INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,'S-100','Sam Student','2014-05-01')`, [stuUser]);
const guaUser = await newUser({ email: null, username: "gua100" });
await id(`INSERT INTO guardian (user_id, full_name, phone) VALUES ($1, 'Gita Guardian', '0772223333')`, [guaUser]);
const odd = await newUser({ name: "100% Odd_Name", email: "odd@example.com" });

const names = (r: { users: { name: string }[] }) => r.users.map((u) => u.name);

describe("users register", () => {
  test("every login is a row; the name falls back to the linked record, and kinds say what it is linked to", async () => {
    const r = await admin.users({});
    eq(r.total, 6, "total");
    const byId = new Map(r.users.map((u) => [u.id, u]));
    eq([byId.get(lecUser)!.name, byId.get(stuUser)!.name, byId.get(guaUser)!.name], ["Mr Silva Lecturer", "Sam Student", "Gita Guardian"], "fallback names");
    eq([byId.get(boss)!.kinds, byId.get(counselor)!.kinds, byId.get(lecUser)!.kinds, byId.get(stuUser)!.kinds, byId.get(guaUser)!.kinds], [["staff"], ["staff"], ["lecturer"], ["student"], ["guardian"]], "kinds");
    eq([byId.get(counselor)!.roleCount, byId.get(boss)!.roleCount, byId.get(lecUser)!.roleCount], [3, 1, 0], "role counts");
    eq([byId.get(stuUser)!.status, byId.get(boss)!.twoFactorEnabled], ["disabled", false], "status and 2FA");
    eq(names(r), ["100% Odd_Name", "Boss Bandara", "Chamari Counselor", "Gita Guardian", "Mr Silva Lecturer", "Sam Student"], "ordered by name");
  });

  test("a user holding only the lecturer role is a lecturer, not staff", async () => {
    await q(`UPDATE organization SET enabled_modules = '{"lecturer_portal": true}'::jsonb`);
    await acl.assignRole({ userId: lecUser, roleName: "lecturer", actor: boss });
    const r = await admin.users({ kind: "staff" });
    eq(r.users.some((u) => u.id === lecUser), false, "not staff");
    eq((await admin.users({ kind: "lecturer" })).users.map((u) => u.id), [lecUser], "lecturer");
    eq((await admin.users({})).users.find((u) => u.id === lecUser)!.roleCount, 1, "the assignment still counts");
    await acl.revokeRole({ userId: lecUser, roleName: "lecturer", actor: boss });
  });

  test("filters by status and kind, and searches name, email, username and phone with % as a plain character", async () => {
    eq(names(await admin.users({ status: "disabled" })), ["Sam Student"], "status");
    eq(names(await admin.users({ kind: "staff" })), ["Boss Bandara", "Chamari Counselor"], "staff");
    eq(names(await admin.users({ kind: "guardian" })), ["Gita Guardian"], "guardian");
    eq(names(await admin.users({ kind: "student" })), ["Sam Student"], "student");
    eq(names(await admin.users({ search: "CHAMARI" })), ["Chamari Counselor"], "name");
    eq(names(await admin.users({ search: "silva.lec" })), ["Mr Silva Lecturer"], "username");
    eq(names(await admin.users({ search: "0772223333" })), [], "a guardian's own phone is not the login's phone");
    eq(names(await admin.users({ search: "0771110000" })), ["Chamari Counselor"], "phone");
    eq(names(await admin.users({ search: "odd@example" })), ["100% Odd_Name"], "email");
    eq(names(await admin.users({ search: "100%" })), ["100% Odd_Name"], "percent");
    eq(names(await admin.users({ search: "d_N" })), ["100% Odd_Name"], "underscore");
    eq(names(await admin.users({ search: "  " })).length, 6, "blank");
    eq(names(await admin.users({ kind: "staff", status: "disabled" })), [], "both");
  });

  test("pages are stable and the total is the whole filtered list", async () => {
    const a = await admin.users({ limit: 4, offset: 0 });
    const b = await admin.users({ limit: 4, offset: 4 });
    eq([a.users.length, b.users.length, a.total, b.total], [4, 2, 6, 6], "sizes");
    eq(new Set([...a.users, ...b.users].map((u) => u.id)).size, 6, "no repeats");
    eq((await admin.users({ limit: 1000 })).users.length, 6, "capped, not an error");
    eq((await admin.users({ offset: 100 })).users.length, 0, "past the end");
    const f = await admin.users({ kind: "staff", limit: 1 });
    eq([f.users.length, f.total], [1, 2], "total follows the filter");
  });
});

describe("a long register", () => {
  test("the default page is 20 rows and a page is at most 100", async () => {
    await q(`INSERT INTO "user" (name, email) SELECT 'Bulk ' || lpad(g::text, 3, '0'), 'bulk' || g || '@example.com' FROM generate_series(1, 105) g`);
    try {
      const d = await admin.users({});
      eq([d.users.length, d.total], [20, 111], "default 20");
      eq((await admin.users({ limit: 1000 })).users.length, 100, "capped at 100");
      eq((await admin.users({ search: "bulk", limit: 5, offset: 100 })).users.map((u) => u.name), ["Bulk 101", "Bulk 102", "Bulk 103", "Bulk 104", "Bulk 105"], "a later page of a search");
    } finally {
      await q(`DELETE FROM "user" WHERE email LIKE 'bulk%@example.com'`);
    }
  });
});

describe("one user in full", () => {
  test("shows sign-in facts, linked records and every assignment with its branch", async () => {
    const d = await admin.user({ id: counselor });
    eq([d.user.name, d.user.phone, d.user.status, d.user.twoFactorEnabled], ["Chamari Counselor", "0771110000", "active", false], "user");
    eq(d.assignments.map((a) => [a.role, a.branchName]), [["attendance_marker", null], ["student_counselor", "Kandy"], ["student_counselor", "Main"]], "assignments");
    // Each carries the id of the role it was reviewed under, so a later change can name it.
    const roleIds = new Map((await q(`SELECT name, id FROM role WHERE name IN ('attendance_marker','student_counselor')`)).map((r) => [String(r.name), String(r.id)]));
    eq(d.assignments.map((a) => a.roleId), d.assignments.map((a) => roleIds.get(a.role)), "assignment role ids");
    eq(d.profiles, [], "no linked records");
    const s = await admin.user({ id: stuUser });
    eq(s.profiles.map((p) => [p.kind, p.label, p.hint]), [["student", "Sam Student", "S-100"]], "student record");
    eq(s.user.name, "Sam Student", "name falls back");
    eq((await admin.user({ id: guaUser })).profiles.map((p) => p.kind), ["guardian"], "guardian");
  });

  test("an unknown user is not found", async () => {
    await fails("not_found", () => admin.user({ id: "00000000-0000-4000-8000-000000000000" }));
  });
});

describe("roles and permissions", () => {
  test("every role with its permissions and how many users hold it, a user counted once", async () => {
    const r = await admin.roles();
    const by = new Map(r.roles.map((x) => [x.name, x]));
    eq(r.roles.map((x) => x.name), [...r.roles.map((x) => x.name)].sort(), "ordered by name");
    eq([by.get("student_counselor")!.holders, by.get("attendance_marker")!.holders, by.get("root_admin")!.holders, by.get("payment_handler")!.holders], [1, 1, 1, 0], "holders");
    eq([by.get("root_admin")!.isSystem, by.get("payment_handler")!.permissionCodes.includes("payments.verify")], [true, true], "system and permissions");
    eq(by.get("attendance_marker")!.permissionCodes, ["attendance.mark", "attendance.read", "students.read"], "codes in order");
  });

  test("the catalogue lists every code with the roles that hold it", async () => {
    const p = (await admin.permissions()).permissions;
    eq(p.map((x) => x.code), [...p.map((x) => x.code)].sort(), "ordered by code");
    eq(p.find((x) => x.code === "payments.verify")!.roles.includes("payment_handler"), true, "holder listed");
    eq(p.find((x) => x.code === "roles.manage")!.roles, ["root_admin"], "root only");
  });
});

describe("custom roles", () => {
  test("a role is created with its permissions, audited, and then works like any other", async () => {
    const r = await admin.createRole({ name: "fee_clerk", description: "  Checks fees  ", permissionCodes: ["payments.verify", "invoices.read", "invoices.read"], actor: boss });
    const row = (await q(`SELECT name, description, is_system FROM role WHERE id = $1`, [r.id]))[0]!;
    eq([row.name, row.description, row.is_system], ["fee_clerk", "Checks fees", false], "row");
    eq((await q(`SELECT p.code FROM role_permission rp JOIN permission p ON p.id = rp.permission_id WHERE rp.role_id = $1 ORDER BY p.code`, [r.id])).map((x) => x.code), ["invoices.read", "payments.verify"], "permissions, once each");
    const a = (await q(`SELECT actor_user_id, after_data FROM audit_log WHERE action = 'role.create' AND entity_id = $1`, [r.id]));
    eq([a.length, String(a[0]!.actor_user_id), (a[0]!.after_data as { permissions: string[] }).permissions], [1, boss, ["invoices.read", "payments.verify"]], "audit");
    const clerk = await newUser({ name: "Clerk" });
    await acl.assignRole({ userId: clerk, roleName: "fee_clerk", branchId: b1, actor: boss });
    eq([await authorize(db, clerk, "payments.verify", { branchId: b1 }), await authorize(db, clerk, "payments.verify", { branchId: b2 }), await authorize(db, clerk, "payments.record_cash", { branchId: b1 })], [true, false, false], "the role's permissions, in its branch");
  });

  test("a name is trimmed before it is checked and stored", async () => {
    const r = await admin.createRole({ name: "  padded_role  ", permissionCodes: ["students.read"], actor: boss });
    eq(String((await q(`SELECT name FROM role WHERE id = $1`, [r.id]))[0]!.name), "padded_role", "stored trimmed");
    await admin.deleteRole({ roleId: r.id, actor: boss });
  });

  test("a bad name, a taken name, an unknown or empty permission list and a long description are refused", async () => {
    for (const bad of ["", "A", "Fee Clerk", "fee-clerk", "1clerk", "x".repeat(51), "fee clerk"]) await fails("invalid_input", () => admin.createRole({ name: bad, permissionCodes: ["students.read"], actor: boss }));
    await fails("role_exists", () => admin.createRole({ name: "fee_clerk", permissionCodes: ["students.read"], actor: boss }));
    await fails("role_exists", () => admin.createRole({ name: "root_admin", permissionCodes: ["students.read"], actor: boss }));
    await fails("invalid_input", () => admin.createRole({ name: "ghost_role", permissionCodes: [], actor: boss }));
    await fails("invalid_input", () => admin.createRole({ name: "ghost_role", permissionCodes: ["students.read", "no.such_code"], actor: boss }));
    await fails("invalid_input", () => admin.createRole({ name: "ghost_role", description: "x".repeat(301), permissionCodes: ["students.read"], actor: boss }));
    eq(Number((await q(`SELECT count(*)::int AS c FROM role WHERE name = 'ghost_role'`))[0]!.c), 0, "nothing was created");
    await admin.createRole({ name: "x".repeat(50).replace(/^x/, "a"), permissionCodes: ["students.read"], actor: boss });
  });

  test("a custom role's permissions are replaced and the audit row says what was added and removed", async () => {
    const roleId = String((await q(`SELECT id FROM role WHERE name = 'fee_clerk'`))[0]!.id);
    await admin.updateRole({ roleId, description: null, permissionCodes: ["invoices.read", "payments.record_cash"], actor: boss });
    eq((await q(`SELECT p.code FROM role_permission rp JOIN permission p ON p.id = rp.permission_id WHERE rp.role_id = $1 ORDER BY p.code`, [roleId])).map((x) => x.code), ["invoices.read", "payments.record_cash"], "replaced");
    eq((await q(`SELECT description FROM role WHERE id = $1`, [roleId]))[0]!.description, null, "description cleared");
    const a = (await q(`SELECT before_data, after_data FROM audit_log WHERE action = 'role.update' AND entity_id = $1`, [roleId]))[0]!;
    const after = a.after_data as { added: string[]; removed: string[] };
    eq([after.added, after.removed, (a.before_data as { permissions: string[] }).permissions], [["payments.record_cash"], ["payments.verify"], ["invoices.read", "payments.verify"]], "audit");
    const clerk = String((await q(`SELECT user_id FROM staff_role_assignment WHERE role_id = $1`, [roleId]))[0]!.user_id);
    eq([await authorize(db, clerk, "payments.verify", { branchId: b1 }), await authorize(db, clerk, "payments.record_cash", { branchId: b1 })], [false, true], "takes effect at once");
  });

  test("a built-in role cannot be changed or deleted, and an unknown role or permission is refused", async () => {
    const root = String((await q(`SELECT id FROM role WHERE name = 'root_admin'`))[0]!.id);
    const lec = String((await q(`SELECT id FROM role WHERE name = 'payment_handler'`))[0]!.id);
    await fails("forbidden", () => admin.updateRole({ roleId: root, permissionCodes: ["students.read"], actor: boss }));
    await fails("forbidden", () => admin.updateRole({ roleId: lec, permissionCodes: ["students.read"], actor: boss }));
    await fails("forbidden", () => admin.deleteRole({ roleId: lec, actor: boss }));
    await fails("not_found", () => admin.updateRole({ roleId: "00000000-0000-4000-8000-000000000000", permissionCodes: ["students.read"], actor: boss }));
    await fails("not_found", () => admin.deleteRole({ roleId: "00000000-0000-4000-8000-000000000000", actor: boss }));
    const mine = String((await q(`SELECT id FROM role WHERE name = 'fee_clerk'`))[0]!.id);
    await fails("invalid_input", () => admin.updateRole({ roleId: mine, permissionCodes: ["no.such_code"], actor: boss }));
    await fails("invalid_input", () => admin.updateRole({ roleId: mine, permissionCodes: [], actor: boss }));
    await fails("invalid_input", () => admin.updateRole({ roleId: mine, description: "x".repeat(301), permissionCodes: ["students.read"], actor: boss }));
    eq((await q(`SELECT count(*)::int AS c FROM role_permission WHERE role_id = $1`, [mine]))[0]!.c, 2, "unchanged after the refusals");
  });

  test("a role that is still assigned stays, and a free one is deleted with its permissions", async () => {
    const mine = String((await q(`SELECT id FROM role WHERE name = 'fee_clerk'`))[0]!.id);
    await fails("role_in_use", () => admin.deleteRole({ roleId: mine, actor: boss }));
    eq(Number((await q(`SELECT count(*)::int AS c FROM role WHERE id = $1`, [mine]))[0]!.c), 1, "still there");
    const clerk = String((await q(`SELECT user_id FROM staff_role_assignment WHERE role_id = $1`, [mine]))[0]!.user_id);
    await acl.revokeRole({ userId: clerk, roleName: "fee_clerk", branchId: b1, actor: boss });
    await admin.deleteRole({ roleId: mine, actor: boss });
    eq([Number((await q(`SELECT count(*)::int AS c FROM role WHERE id = $1`, [mine]))[0]!.c), Number((await q(`SELECT count(*)::int AS c FROM role_permission WHERE role_id = $1`, [mine]))[0]!.c)], [0, 0], "gone");
    const a = (await q(`SELECT before_data FROM audit_log WHERE action = 'role.delete' AND entity_id = $1`, [mine]))[0]!;
    eq((a.before_data as { name: string; permissions: string[] }).name, "fee_clerk", "audit keeps the name");
    await fails("not_found", () => acl.assignRole({ userId: boss, roleName: "fee_clerk", actor: boss }));
  });
});

describe("a role changed or replaced under a reviewer", () => {
  const permsOf = async (roleId: string) =>
    (await q(`SELECT p.code FROM role_permission rp JOIN permission p ON p.id = rp.permission_id WHERE rp.role_id = $1 ORDER BY p.code`, [roleId])).map((r) => String(r.code));

  test("two creates that both pass the name check: the loser gets role_exists, not a database error", async () => {
    await admin.createRole({ name: "race_role", permissionCodes: ["students.read"], actor: boss });
    // A service whose duplicate look-up misses, as when the other request had not committed yet; the unique index then decides.
    const blind = {
      transaction: <T>(cb: (tx: unknown) => Promise<T>) =>
        db.transaction((tx) => {
          let selects = 0;
          return cb(
            new Proxy(tx as object, {
              get(t, k) {
                const v = (t as Record<string | symbol, unknown>)[k];
                if (k === "select") {
                  return (...a: unknown[]) => {
                    selects++;
                    return selects === 2 ? { from: () => ({ where: () => Promise.resolve([]) }) } : (v as (...x: unknown[]) => unknown).apply(t, a);
                  };
                }
                return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(t) : v;
              },
            }),
          );
        }),
    };
    const racer = createAccessAdminService(blind as never);
    await fails("role_exists", () => racer.createRole({ name: "race_role", permissionCodes: ["students.read"], actor: boss }));
    eq(Number((await q(`SELECT count(*)::int AS n FROM role WHERE name = 'race_role'`))[0]!.n), 1);
  });

  test("a database error other than the role-name clash is not passed off as role_exists", async () => {
    const failing = (error: unknown) => ({
      transaction: <T>(cb: (tx: unknown) => Promise<T>) =>
        db.transaction((tx) =>
          cb(
            new Proxy(tx as object, {
              get(t, k) {
                const v = (t as Record<string | symbol, unknown>)[k];
                if (k === "insert") return () => ({ values: () => ({ returning: () => Promise.reject(error) }) });
                return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(t) : v;
              },
            }),
          ),
        ),
    });
    const input = { name: "never_made", permissionCodes: ["students.read"], actor: boss };
    const other = Object.assign(new Error("boom"), { code: "XX000" });
    const wrongIndex = Object.assign(new Error("duplicate key value violates unique constraint \"some_other_uq\""), { code: "23505", constraint: "some_other_uq" });
    for (const error of [other, wrongIndex]) {
      const e = await createAccessAdminService(failing(error) as never).createRole(input).then(() => null, (x: unknown) => x);
      // The very object that was injected, not one that merely serializes the same.
      if (e !== error) throw new Error("the injected error was not the one propagated");
    }
    eq(Number((await q(`SELECT count(*)::int AS n FROM role WHERE name = 'never_made'`))[0]!.n), 0);
  });

  test("an edit that was drawn from older permissions is refused and changes nothing; one from the current set goes through", async () => {
    const { id: roleId } = await admin.createRole({ name: "stale_edit", permissionCodes: ["students.read", "invoices.read"], actor: boss });
    // Another administrator removes invoices.read.
    await admin.updateRole({ roleId, permissionCodes: ["students.read"], actor: boss });
    await fails("role_changed", () => admin.updateRole({ roleId, description: "Only a description", permissionCodes: ["students.read", "invoices.read"], basePermissionCodes: ["invoices.read", "students.read"], actor: boss }));
    eq(await permsOf(roleId), ["students.read"]);
    eq(Number((await q(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'role.update' AND entity_id = $1`, [roleId]))[0]!.n), 1);
    // The same number of permissions with one different, and a longer list that starts the same, are both other sets.
    await fails("role_changed", () => admin.updateRole({ roleId, permissionCodes: ["students.read"], basePermissionCodes: ["invoices.read"], actor: boss }));
    await fails("role_changed", () => admin.updateRole({ roleId, permissionCodes: ["students.read"], basePermissionCodes: ["students.read", "students.update"], actor: boss }));
    // An editor that started from fewer permissions than the role now has (a prefix of them) is stale too.
    await fails("role_changed", () => admin.updateRole({ roleId, permissionCodes: ["students.read"], basePermissionCodes: [], actor: boss }));
    eq(await permsOf(roleId), ["students.read"]);
    // The same set in another order, with a repeat, is the same set.
    await admin.updateRole({ roleId, description: "Fresh", permissionCodes: ["students.read", "payments.verify"], basePermissionCodes: ["students.read", "students.read"], actor: boss });
    eq(await permsOf(roleId), ["payments.verify", "students.read"]);
    // Not saying what it loaded still works (older callers).
    await admin.updateRole({ roleId, permissionCodes: ["students.read"], actor: boss });
    eq(await permsOf(roleId), ["students.read"]);
  });

  test("assigning or taking away a role by the id that was reviewed: a role deleted and recreated under the name is refused", async () => {
    const user = await newUser({ name: "Holder Hasini" });
    const { id: oldId } = await admin.createRole({ name: "replaced_role", permissionCodes: ["students.read"], actor: boss });
    await admin.deleteRole({ roleId: oldId, actor: boss });
    const { id: newId } = await admin.createRole({ name: "replaced_role", permissionCodes: ["payments.verify"], actor: boss });
    const held = async () => Number((await q(`SELECT count(*)::int AS n FROM staff_role_assignment WHERE user_id = $1 AND role_id = $2`, [user, newId]))[0]!.n);

    await fails("role_changed", () => acl.assignRole({ userId: user, roleName: "replaced_role", roleId: oldId, actor: boss }));
    eq(await held(), 0);
    await acl.assignRole({ userId: user, roleName: "replaced_role", roleId: newId, actor: boss });
    eq(await held(), 1);
    await fails("role_changed", () => acl.revokeRole({ userId: user, roleName: "replaced_role", roleId: oldId, actor: boss }));
    eq(await held(), 1);
    eq(await acl.revokeRole({ userId: user, roleName: "replaced_role", roleId: newId, actor: boss }), true);
    eq(await held(), 0);
    // The same id in another spelling is the same role.
    await acl.assignRole({ userId: user, roleName: "replaced_role", roleId: newId.toUpperCase(), actor: boss });
    eq(await held(), 1, "upper case assigns");
    eq(await acl.revokeRole({ userId: user, roleName: "replaced_role", roleId: newId.replace(/-/g, ""), actor: boss }), true, "no hyphens revokes");
    eq(await held(), 0);
    // Without an id the name still decides.
    await acl.assignRole({ userId: user, roleName: "replaced_role", actor: boss });
    eq(await held(), 1);
    eq(await acl.revokeRole({ userId: user, roleName: "replaced_role", actor: boss }), true);
  });
});
