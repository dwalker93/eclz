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
  // The user, the credential account Better Auth signs in with, the role and its audit row commit together or not at all: an account without its password or
  // its role could do nothing and would block a retry with the same email, and a crash between the steps must not leave one behind either.
  const created = await db
    .transaction(async (tx) => {
      const [u] = await tx.insert(user).values({ email, name: email, status: "active" }).returning({ id: user.id });
      if (!u) throw new Error("user insert failed");
      await tx.insert(baAccount).values({ accountId: u.id, providerId: "credential", userId: u.id, password: passwordHash });
      // `assignRole` opens its own transaction, which inside this one is a savepoint of it.
      await createAccessControlService(tx as unknown as Db).assignRole({ userId: u.id, roleName: "root_admin", actor: u.id });
      return u;
    })
    .catch((err: unknown) => {
      if ((err as { code?: string; cause?: { code?: string } })?.code === "23505" || (err as { cause?: { code?: string } })?.cause?.code === "23505") {
        throw new ServiceError("invalid_input", "That email is already used by another account.");
      }
      throw err;
    });
  return { userId: created.id, email };
}
