import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { bankAccount, branch, payment, paymentMethod } from "@workspace/db/schema";
import { isConstraintError, writeAudit } from "./audit";
import { authorize, branchScope, canonicalUuid, requirePermission } from "./authorization";
import { ServiceError } from "./errors";
import type { Db, Tx } from "./types";

const LABEL_MAX = 60;
const NAME_MAX = 100;

/** The gateway is set up with Integrations, which does not exist yet, so it is not offered here. */
const MANAGED_TYPES = ["cash", "bank_transfer"] as const;

export type PaymentMethodRecord = { id: string; type: (typeof MANAGED_TYPES)[number]; label: string; isActive: boolean; paymentCount: number | null };
export type BankAccountRecord = {
  id: string;
  branchId: string;
  branchName: string;
  bankName: string;
  bankBranchName: string | null;
  accountName: string;
  /** The last four characters. The whole number is read on its own, on request. */
  accountEnd: string;
  isActive: boolean;
  /** A payment refers to it, so its bank and number can no longer change. */
  used: boolean;
};

function required(raw: string, max: number, what: string): string {
  const v = raw.trim().replace(/\s+/g, " ");
  if (!v) throw new ServiceError("invalid_input", `${what} is needed.`);
  if (v.length > max) throw new ServiceError("invalid_input", `${what} is at most ${max} characters.`);
  return v;
}

/** Blank is "none". */
function optional(raw: string | null | undefined, max: number, what: string): string | null {
  return (raw ?? "").trim() ? required(raw!, max, what) : null;
}

/** Spaces and hyphens are only for reading, so they are not stored: the same number typed two ways is one account. */
function accountNumber(raw: string): string {
  const v = raw.replace(/[\s-]/g, "");
  if (!/^\d{5,30}$/.test(v)) throw new ServiceError("invalid_input", "An account number has 5 to 30 digits.");
  return v;
}

const masked = (n: string) => `••••${n.slice(-4)}`;

const TAKEN = "This branch already has that account number at that bank.";

/**
 * How the institute takes money. The two methods are organization-wide (`organization.update`); a bank account belongs to one branch
 * (`branches.manage` there). Nothing is ever deleted: payments and receipts refer to both.
 */
export function createPaymentSettingsService(db: Db) {
  async function lockedAccount(tx: Tx, actor: string, accountId: string) {
    const [row] = await tx.select().from(bankAccount).where(eq(bankAccount.id, canonicalUuid(accountId))).for("update");
    if (!row) throw new ServiceError("not_found", "Bank account not found.");
    await requirePermission(tx, actor, "branches.manage", { branchId: row.branchId });
    return row;
  }

  /** One change to a branch's accounts at a time: the duplicate check ignores letter case, which the unique constraint does not. */
  const serialize = (tx: Tx, branchId: string) => tx.execute(sql`SELECT pg_advisory_xact_lock(7020, hashtext(${branchId}))`);

  async function taken(tx: Tx, branchId: string, bankName: string, number: string, exceptId?: string): Promise<boolean> {
    const [clash] = await tx
      .select({ id: bankAccount.id })
      .from(bankAccount)
      .where(and(eq(bankAccount.branchId, branchId), eq(bankAccount.accountNumber, number), sql`lower(${bankAccount.bankName}) = lower(${bankName})`, exceptId ? ne(bankAccount.id, exceptId) : undefined))
      .limit(1);
    return !!clash;
  }

  const duplicate = (e: unknown) => (isConstraintError(e, "bank_account_number_uq", "23505") ? new ServiceError("invalid_input", TAKEN) : e);

  return {
    /** The methods, the bank accounts of the branches the caller manages, and those branches for the add form. */
    async overview(input: { actor: string }): Promise<{ canManageMethods: boolean; methods: PaymentMethodRecord[]; accounts: BankAccountRecord[]; branches: { id: string; name: string }[] }> {
      const canManageMethods = await authorize(db, input.actor, "organization.update", { branchId: null });
      const scope = await branchScope(db, input.actor, "branches.manage");
      const none = scope !== "all" && scope.length === 0;
      if (!canManageMethods && none) throw new ServiceError("forbidden", "You may not manage payment methods.");

      const rows = await db
        .select({ id: paymentMethod.id, type: paymentMethod.type, label: paymentMethod.label, isActive: paymentMethod.isActive })
        .from(paymentMethod)
        .where(inArray(paymentMethod.type, [...MANAGED_TYPES]))
        .orderBy(asc(paymentMethod.type), asc(paymentMethod.id));
      // Counts cover every branch, so only someone who manages the methods sees them.
      const counts = canManageMethods
        ? new Map((await db.select({ id: payment.paymentMethodId, n: sql<number>`count(*)::int` }).from(payment).groupBy(payment.paymentMethodId)).map((r) => [r.id, r.n]))
        : null;
      const methods = rows.map((r) => ({ ...r, type: r.type as PaymentMethodRecord["type"], paymentCount: counts ? (counts.get(r.id) ?? 0) : null }));

      const branches = none
        ? []
        : await db.select({ id: branch.id, name: branch.name }).from(branch).where(scope === "all" ? undefined : inArray(branch.id, scope)).orderBy(asc(branch.name), asc(branch.id));
      const accounts = none
        ? []
        : await db
            .select({
              id: bankAccount.id,
              branchId: bankAccount.branchId,
              branchName: branch.name,
              bankName: bankAccount.bankName,
              bankBranchName: bankAccount.branchName,
              accountName: bankAccount.accountName,
              accountEnd: sql<string>`right(${bankAccount.accountNumber}, 4)`,
              isActive: bankAccount.isActive,
              used: sql<boolean>`exists (select 1 from ${payment} where ${payment.bankAccountId} = "bank_account"."id")`,
            })
            .from(bankAccount)
            .innerJoin(branch, eq(branch.id, bankAccount.branchId))
            .where(scope === "all" ? undefined : inArray(bankAccount.branchId, scope))
            .orderBy(asc(branch.name), asc(bankAccount.bankName), asc(bankAccount.id));
      return { canManageMethods, methods, accounts, branches };
    },

    /** Renames a method or switches it on or off. Past payments keep pointing at it either way. */
    async updateMethod(input: { actor: string; methodId: string; label?: string; isActive?: boolean }): Promise<void> {
      await requirePermission(db, input.actor, "organization.update", { branchId: null });
      const id = canonicalUuid(input.methodId);
      const label = input.label === undefined ? undefined : required(input.label, LABEL_MAX, "A name");
      await db.transaction(async (tx) => {
        // Every method row in id order, so two renames cannot both take the same name.
        const all = await tx.select().from(paymentMethod).orderBy(asc(paymentMethod.id)).for("update");
        const before = all.find((m) => m.id === id);
        if (!before || !(MANAGED_TYPES as readonly string[]).includes(before.type)) throw new ServiceError("not_found", "Payment method not found.");
        if (label !== undefined && all.some((m) => m.id !== id && m.label.toLowerCase() === label.toLowerCase())) {
          throw new ServiceError("invalid_input", "Another payment method already has that name.");
        }
        const change = {
          ...(label !== undefined && label !== before.label ? { label } : {}),
          ...(input.isActive !== undefined && input.isActive !== before.isActive ? { isActive: input.isActive } : {}),
        };
        if (Object.keys(change).length === 0) return;
        await tx.update(paymentMethod).set(change).where(eq(paymentMethod.id, id));
        await writeAudit(tx, {
          actor: input.actor,
          action: "payment_method.update",
          entityType: "payment_method",
          entityId: id,
          before: { label: before.label, isActive: before.isActive },
          after: { label: before.label, isActive: before.isActive, ...change },
        });
      });
    },

    /** The whole number of one account, for someone who manages its branch. */
    async accountNumber(input: { actor: string; accountId: string }): Promise<string> {
      const [row] = await db.select({ branchId: bankAccount.branchId, number: bankAccount.accountNumber }).from(bankAccount).where(eq(bankAccount.id, canonicalUuid(input.accountId)));
      if (!row) throw new ServiceError("not_found", "Bank account not found.");
      await requirePermission(db, input.actor, "branches.manage", { branchId: row.branchId });
      return row.number;
    },

    async addAccount(input: { actor: string; branchId: string; bankName: string; bankBranchName?: string | null; accountName: string; accountNumber: string }): Promise<{ id: string }> {
      const branchId = canonicalUuid(input.branchId);
      await requirePermission(db, input.actor, "branches.manage", { branchId });
      const values = {
        branchId,
        bankName: required(input.bankName, NAME_MAX, "A bank name"),
        branchName: optional(input.bankBranchName, NAME_MAX, "A bank branch"),
        accountName: required(input.accountName, NAME_MAX, "An account name"),
        accountNumber: accountNumber(input.accountNumber),
      };
      try {
        return await db.transaction(async (tx) => {
          const [found] = await tx.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
          if (!found) throw new ServiceError("not_found", "Branch not found.");
          await serialize(tx, branchId);
          if (await taken(tx, branchId, values.bankName, values.accountNumber)) throw new ServiceError("invalid_input", TAKEN);
          const [row] = await tx.insert(bankAccount).values(values).returning({ id: bankAccount.id });
          await writeAudit(tx, { actor: input.actor, action: "bank_account.create", entityType: "bank_account", entityId: row!.id, after: { ...values, accountNumber: masked(values.accountNumber) } });
          return { id: row!.id };
        });
      } catch (e) {
        throw duplicate(e);
      }
    },

    /** A field left out stays. The branch of an account never changes. */
    async updateAccount(input: { actor: string; accountId: string; bankName?: string; bankBranchName?: string | null; accountName?: string; accountNumber?: string; isActive?: boolean }): Promise<void> {
      const wanted = {
        bankName: input.bankName === undefined ? undefined : required(input.bankName, NAME_MAX, "A bank name"),
        branchName: input.bankBranchName === undefined ? undefined : optional(input.bankBranchName, NAME_MAX, "A bank branch"),
        accountName: input.accountName === undefined ? undefined : required(input.accountName, NAME_MAX, "An account name"),
        accountNumber: input.accountNumber === undefined ? undefined : accountNumber(input.accountNumber),
        isActive: input.isActive,
      };
      try {
        await db.transaction(async (tx) => {
          // The row lock also waits for a payment that is being recorded against this account, so the check below sees it.
          const before = await lockedAccount(tx, input.actor, input.accountId);
          const change = Object.fromEntries(Object.entries(wanted).filter(([key, value]) => value !== undefined && value !== before[key as keyof typeof wanted])) as Partial<typeof before>;
          if (Object.keys(change).length === 0) return;
          if (change.bankName !== undefined || change.accountNumber !== undefined) {
            const [paid] = await tx.select({ id: payment.id }).from(payment).where(eq(payment.bankAccountId, before.id)).limit(1);
            if (paid) throw new ServiceError("invalid_input", "Payments already refer to this account, so its bank and number cannot change. Deactivate it and add a new one.");
            await serialize(tx, before.branchId);
            if (await taken(tx, before.branchId, change.bankName ?? before.bankName, change.accountNumber ?? before.accountNumber, before.id)) throw new ServiceError("invalid_input", TAKEN);
          }
          await tx.update(bankAccount).set(change).where(eq(bankAccount.id, before.id));
          const shown = (row: typeof before) => ({ bankName: row.bankName, branchName: row.branchName, accountName: row.accountName, accountNumber: masked(row.accountNumber), isActive: row.isActive });
          await writeAudit(tx, { actor: input.actor, action: "bank_account.update", entityType: "bank_account", entityId: before.id, before: shown(before), after: shown({ ...before, ...change }) });
        });
      } catch (e) {
        throw duplicate(e);
      }
    },
  };
}
