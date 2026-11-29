import { hashPassword } from "better-auth/crypto";
import { and, eq, isNull } from "drizzle-orm";
import { baAccount, role, staffRoleAssignment, user } from "@workspace/db/schema";
import { createAccessControlService, ServiceError, type Db } from "@workspace/domain";
import { checkPassword } from "./password";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The first administrator of a new deployment: a user with this email and password and the `root_admin` role, so there is someone who can sign in
 * (the seed creates the organisation and the roles, not accounts). It refuses when an all-branches `root_admin` already exists: later administrators are
 * added through the API by an existing one. The account still goes through the authenticator setup at its first sign-in, like every staff account.
 */
export async function createFirstAdmin(db: Db, input: { email: string; password: string }): Promise<{ userId: string; email: string }> {
  const email = input.email.trim().toLowerCase();
  if (email.length > 200 || !EMAIL.test(email)) throw new ServiceError("invalid_input", "Enter a valid email address.");
  checkPassword(input.password);
  const [existing] = await db
    .select({ id: staffRoleAssignment.id })
    .from(staffRoleAssignment)
    .innerJoin(role, eq(role.id, staffRoleAssignment.roleId))
    .innerJoin(user, eq(user.id, staffRoleAssignment.userId))
    .where(and(eq(role.name, "root_admin"), isNull(staffRoleAssignment.branchId), eq(user.status, "active")))
    .limit(1);
  if (existing) throw new ServiceError("invalid_input", "An administrator already exists. Sign in with it, or add the new one from the admin app.");
  const passwordHash = await hashPassword(input.password);
  // The user and the credential account Better Auth signs in with, together: a user without its password could not sign in and would block a retry.
  const [created] = await db.transaction(async (tx) => {
    const [u] = await tx.insert(user).values({ email, name: email, status: "active" }).returning({ id: user.id });
    await tx.insert(baAccount).values({ accountId: u!.id, providerId: "credential", userId: u!.id, password: passwordHash });
    return [u];
  }).catch((err: unknown) => {
    if ((err as { code?: string; cause?: { code?: string } })?.code === "23505" || (err as { cause?: { code?: string } })?.cause?.code === "23505") {
      throw new ServiceError("invalid_input", "That email is already used by another account.");
    }
    throw err;
  });
  if (!created) throw new Error("user insert failed");
  try {
    await createAccessControlService(db).assignRole({ userId: created.id, roleName: "root_admin", actor: created.id });
  } catch (err) {
    // Leave nothing half made: an account without the role could not do anything and would block a retry with the same email.
    await db.delete(user).where(eq(user.id, created.id)).catch(() => {});
    throw err;
  }
  return { userId: created.id, email };
}
