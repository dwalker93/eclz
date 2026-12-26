/** Payment methods and bank accounts: who may change what, what gets locked, and what is written to the audit log. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createPaymentService, createPaymentSettingsService, hmacSigner } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb();
afterAll(async () => {
  await close();
});

const acl = createAccessControlService(db);
const settings = createPaymentSettingsService(db);
const pay = createPaymentService(db, { signer: hmacSigner("s") });

const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
const b2 = await id(`INSERT INTO branch (organization_id, name) SELECT id, 'Kandy' FROM organization`);
const user = (email: string) => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [email]);
const root = await user("root@example.com");
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
// A custom role with branches.manage in one branch only.
await q(`INSERT INTO role (name, description) VALUES ('branch_bursar', 'custom')`);
await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'branch_bursar' AND p.code = 'branches.manage'`);
const bursar = await user("bursar@example.com");
await acl.assignRole({ userId: bursar, roleName: "branch_bursar", branchId: b1, actor: root });
const cashier = await user("cashier@example.com");
await acl.assignRole({ userId: cashier, roleName: "payment_handler", branchId: b1, actor: root });

const methodId = async (type: string) => String((await q(`SELECT id FROM payment_method WHERE type = $1`, [type]))[0]!.id);
const cash = await methodId("cash");
const transfer = await methodId("bank_transfer");
const audits = async (action: string) => (await q(`SELECT before_data, after_data FROM audit_log WHERE action = $1 ORDER BY created_at, id`, [action])) as { before_data: any; after_data: any }[];
const add = (over: Partial<Parameters<typeof settings.addAccount>[0]> = {}) => settings.addAccount({ actor: root, branchId: b1, bankName: "BOC", accountName: "Institute", accountNumber: "1000 2000-3000", ...over });

describe("payment methods", () => {
  test("only someone who manages the organization changes them; a branch manager reads them without counts", async () => {
    await fails("forbidden", () => settings.overview({ actor: cashier }));
    const mine = await settings.overview({ actor: bursar });
    eq([mine.canManageMethods, mine.methods.map((m) => [m.type, m.paymentCount])], [false, [["bank_transfer", null], ["cash", null]]]);
    eq(mine.branches.map((b) => b.id), [b1]);
    await fails("forbidden", () => settings.updateMethod({ actor: bursar, methodId: cash, isActive: false }));
    const all = await settings.overview({ actor: root });
    eq([all.canManageMethods, all.methods.map((m) => m.paymentCount), all.branches.map((b) => b.name).length], [true, [0, 0], 2]);
  });

  test("a gateway is neither offered nor changed", async () => {
    const gateway = await id(`INSERT INTO payment_method (organization_id, type, label) SELECT id, 'gateway', 'Card' FROM organization`);
    eq((await settings.overview({ actor: root })).methods.map((m) => m.type), ["bank_transfer", "cash"]);
    await fails("not_found", () => settings.updateMethod({ actor: root, methodId: gateway, isActive: false }));
    await q(`DELETE FROM payment_method WHERE id = $1`, [gateway]);
  });

  test("a rename and a switch are recorded once; names stay apart; nothing changed writes nothing", async () => {
    await fails("invalid_input", () => settings.updateMethod({ actor: root, methodId: cash, label: "  " }));
    await fails("invalid_input", () => settings.updateMethod({ actor: root, methodId: cash, label: "bank TRANSFER" }));
    await fails("invalid_input", () => settings.updateMethod({ actor: root, methodId: cash, label: "x".repeat(61) }));
    await settings.updateMethod({ actor: root, methodId: cash, label: " Cash  at desk ", isActive: false });
    await settings.updateMethod({ actor: root, methodId: cash, label: "Cash at desk", isActive: false });
    const log = await audits("payment_method.update");
    eq(log.length, 1);
    eq([log[0]!.before_data, log[0]!.after_data], [{ label: "Cash", isActive: true }, { label: "Cash at desk", isActive: false }]);
  });

  test("cash that is off cannot be recorded, and can again once on", async () => {
    const record = () => pay.recordCashPayment({ studentId: crypto.randomUUID(), branchId: b1, amount: "1", recordedBy: root } as never);
    await fails("payment_method_invalid", record);
    await settings.updateMethod({ actor: root, methodId: cash, isActive: true });
  });
});

describe("bank accounts", () => {
  test("a branch manager adds and reads accounts of their branch only", async () => {
    await fails("forbidden", () => add({ actor: bursar, branchId: b2 }));
    await fails("forbidden", () => add({ actor: cashier }));
    const { id: mine } = await add({ actor: bursar });
    const { id: other } = await add({ branchId: b2 });
    eq((await settings.overview({ actor: bursar })).accounts.map((a) => [a.id, a.accountEnd, a.used]), [[mine, "3000", false]]);
    eq(await settings.accountNumber({ actor: bursar, accountId: mine.toUpperCase() }), "100020003000");
    await fails("forbidden", () => settings.accountNumber({ actor: bursar, accountId: other }));
    await fails("forbidden", () => settings.accountNumber({ actor: cashier, accountId: mine }));
    await fails("forbidden", () => settings.updateAccount({ actor: bursar, accountId: other, isActive: false }));
    await fails("not_found", () => settings.accountNumber({ actor: root, accountId: crypto.randomUUID() }));
  });

  test("the same number at the same bank is refused in a branch, however it is typed", async () => {
    await fails("invalid_input", () => add({ bankName: "boc", accountNumber: "100020003000" }));
    const { id: second } = await add({ bankName: "HNB" });
    await fails("invalid_input", () => settings.updateAccount({ actor: root, accountId: second, bankName: "Boc" }));
    await fails("invalid_input", () => add({ accountNumber: "12345A" }));
    await fails("invalid_input", () => add({ accountNumber: "1234" }));
    await fails("invalid_input", () => add({ bankName: " " }));
    await fails("invalid_input", () => add({ accountName: "" }));
    await fails("not_found", () => add({ branchId: crypto.randomUUID() }));
  });

  test("changes are recorded with the number masked", async () => {
    const { id: account } = await add({ bankName: "NSB", accountNumber: "55556666", bankBranchName: "Fort" });
    await settings.updateAccount({ actor: root, accountId: account, accountNumber: "77778888", bankBranchName: " ", accountName: "Fees" });
    await settings.updateAccount({ actor: root, accountId: account, accountName: "Fees", accountNumber: "7777-8888" });
    const created = (await audits("bank_account.create")).at(-1)!;
    eq([created.after_data.accountNumber, JSON.stringify(created).includes("55556666")], ["••••6666", false]);
    const changed = await audits("bank_account.update");
    eq(changed.length, 1);
    eq([changed[0]!.before_data.accountNumber, changed[0]!.after_data.accountNumber, changed[0]!.after_data.branchName, changed[0]!.after_data.accountName], ["••••6666", "••••8888", null, "Fees"]);
    eq(JSON.stringify(changed).includes("77778888"), false);
  });

  test("once a payment refers to it, its bank and number are fixed; the rest and deactivation are not", async () => {
    const { id: account } = await add({ bankName: "Sampath", accountNumber: "90909090" });
    const student = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('PS-1', 'Payer', '2012-01-01')`);
    await q(`INSERT INTO payment (student_id, branch_id, payment_method_id, bank_account_id, amount, paid_on, reference_no, status, rejection_reason, submitted_by) VALUES ($1,$2,$3,$4,100,'2026-01-01','R-1','rejected','No slip',$5)`, [student, b1, transfer, account, root]);
    const row = async () => (await settings.overview({ actor: root })).accounts.find((a) => a.id === account)!;
    eq((await row()).used, true);
    eq((await settings.overview({ actor: root })).methods.map((m) => m.paymentCount), [1, 0]);
    await fails("invalid_input", () => settings.updateAccount({ actor: root, accountId: account, accountNumber: "11112222" }));
    await fails("invalid_input", () => settings.updateAccount({ actor: root, accountId: account, bankName: "Seylan" }));
    // The same values are not a change.
    await settings.updateAccount({ actor: root, accountId: account, bankName: "Sampath", accountNumber: "9090-9090", accountName: "Old fees", isActive: false });
    const after = await row();
    eq([after.accountName, after.isActive, after.accountEnd], ["Old fees", false, "9090"]);
    await settings.updateAccount({ actor: root, accountId: account, isActive: true });
    eq((await row()).isActive, true);
  });
});
