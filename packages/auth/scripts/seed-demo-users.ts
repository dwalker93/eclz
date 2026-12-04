/**
 * Demo parents and students to try the sign-in screens with. For a development or staging database only (it refuses when NODE_ENV is production).
 * Run after the migrations, the seed and `create-admin` (the administrator is the "actor" that registers the students):
 *
 *   read -rs DEMO_PASSWORD; export DEMO_PASSWORD      # 10+ characters, typed at a hidden prompt
 *   DATABASE_URL=... bun run seed-demo
 *
 * Safe to run again: students are found by their DEMO-nnn number and nothing is duplicated. It turns the parent portal module on.
 *
 * What you get (every login is listed when it finishes):
 *   - Nimali Perera, 077 123 0001: a parent with NO password yet, to try the first sign-in (phone alone, then choose a password). Child: Kasun.
 *   - Sunil Fernando, 077 123 0002: a parent WITH the demo password, two children (Amaya, Dilan). Signs in with the phone and the password.
 *   - Ruwan Silva, username ruwan.silva: an adult student with the demo password.
 */
import { createDb } from "@workspace/db/client";
import { baAccount, role, staffRoleAssignment, student, user } from "@workspace/db/schema";
import { createStudentService, findGuardianByPhone, ServiceError, type Db, type Tx } from "@workspace/domain";
import { hashPassword } from "better-auth/crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { checkPassword } from "../src/password";

const url = process.env.DATABASE_URL;
const password = process.env.DEMO_PASSWORD;
if (!url || !password) {
  console.error("Set DATABASE_URL and DEMO_PASSWORD (10 or more characters).");
  process.exit(1);
}
if (process.env.NODE_ENV === "production") {
  console.error("Refusing to create demo accounts with NODE_ENV=production.");
  process.exit(1);
}
checkPassword(password);

const { db, client } = createDb(url);
const typed = db as unknown as Db;

async function setPasswordIfNone(userId: string) {
  const [has] = await db.select({ id: baAccount.id }).from(baAccount).where(and(eq(baAccount.userId, userId), eq(baAccount.providerId, "credential"))).limit(1);
  if (has) return false;
  await db.insert(baAccount).values({ accountId: userId, providerId: "credential", userId, password: await hashPassword(password!) });
  return true;
}

try {
  const [admin] = await db
    .select({ id: staffRoleAssignment.userId })
    .from(staffRoleAssignment)
    .innerJoin(role, eq(role.id, staffRoleAssignment.roleId))
    .where(and(eq(role.name, "root_admin"), isNull(staffRoleAssignment.branchId)))
    .limit(1);
  if (!admin) throw new ServiceError("not_found", "No administrator yet. Run `bun run create-admin` first.");
  const [branch] = (await db.execute(sql`SELECT id FROM branch ORDER BY created_at, id LIMIT 1`)) as unknown as { id: string }[];
  if (!branch) throw new ServiceError("not_found", "No branch yet. Run the seed (`bun run db:seed`) first.");
  await db.execute(sql`UPDATE organization SET enabled_modules = COALESCE(enabled_modules, '{}'::jsonb) || '{"parent_portal": true}'::jsonb`);

  const students = createStudentService(typed);
  const actor = admin.id;
  const branchId = branch.id;
  const address = "12 Temple Road, Colombo";
  const demo = [
    { studentNo: "DEMO-001", fullName: "Kasun Perera", dateOfBirth: "2014-05-12", guardians: [{ fullName: "Nimali Perera", phone: "0771230001", address, relationship: "mother", isPrimary: true }] },
    { studentNo: "DEMO-002", fullName: "Amaya Fernando", dateOfBirth: "2012-03-02", guardians: [{ fullName: "Sunil Fernando", phone: "0771230002", address, relationship: "father", isPrimary: true }] },
    { studentNo: "DEMO-003", fullName: "Dilan Fernando", dateOfBirth: "2015-09-20", guardians: [{ fullName: "Sunil Fernando", phone: "0771230002", address, relationship: "father", isPrimary: true }] },
    { studentNo: "DEMO-004", fullName: "Ruwan Silva", dateOfBirth: "2005-01-15", login: { username: "ruwan.silva" }, guardians: [] },
  ];
  for (const d of demo) {
    const [exists] = await db.select({ id: student.id }).from(student).where(eq(student.studentNo, d.studentNo));
    if (exists) {
      console.log(`${d.studentNo} ${d.fullName}: already there`);
      continue;
    }
    await students.register({ actor, branchId, ...d });
    console.log(`${d.studentNo} ${d.fullName}: registered`);
  }

  // Logins with a password: Sunil (by his guardian record) and Ruwan (the student's own login). Nimali is left without one on purpose.
  // Sunil is found the way registration finds a guardian (any spelling of the number: `0771230002`, `+94 77 123 0002`, `94771230002` are one), so a database
  // that already held him in another format still gets the password.
  const sunil = await db.transaction((tx) => findGuardianByPhone(tx as unknown as Tx, "94771230002"));
  const [ruwan] = await db.select({ userId: student.userId }).from(student).where(eq(student.studentNo, "DEMO-004"));
  const passwordOf = async (userId: string | null | undefined) => (userId ? ((await setPasswordIfNone(userId)) ? "password = DEMO_PASSWORD" : "existing password retained (DEMO_PASSWORD was not applied)") : "NOT FOUND: no login for this account");
  const sunilState = await passwordOf(sunil?.userId);
  const ruwanState = await passwordOf(ruwan?.userId);

  const rows = await db.select({ username: user.username, phone: user.phone }).from(user).where(sql`${user.username} IN ('parent-94771230001','parent-94771230002','ruwan.silva')`);
  console.log(
    `\nSign in at the public portal (/sign-in):\n  Nimali Perera (parent, no password yet): "First time here?" -> phone 077 123 0001, then choose a password\n  Sunil Fernando (parent): phone 077 123 0002, ${sunilState}\n  Ruwan Silva (student): username ruwan.silva, ${ruwanState}\n(${rows.length} of 3 logins found)`,
  );
} catch (err) {
  if (err instanceof ServiceError) {
    console.error(err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
} finally {
  await client.end();
}
