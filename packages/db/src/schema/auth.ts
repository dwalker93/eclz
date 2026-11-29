import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, text, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { user } from "./core";
import { createdAt, pk, tstz } from "./helpers";

/** Fixed-window counters for sign-in, first-login and code attempts, kept in the database so they work across servers. */
export const authRateLimit = pgTable(
  "auth_rate_limit",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    windowStart: tstz("window_start").notNull(),
  },
  (t) => [check("auth_rate_limit_count_check", sql`${t.count} >= 0`)],
);

// ---- Better Auth tables (the library owns what is in them; the table and column names are its defaults in snake_case) ----

/** A signed-in browser or device (Better Auth). */
export const baSession = pgTable(
  "session",
  {
    id: pk(),
    userId: uuid("user_id")
      .notNull()
      .references((): AnyPgColumn => user.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: tstz("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("session_user_idx").on(t.userId), index("session_expires_idx").on(t.expiresAt)],
);

/** How a user signs in (Better Auth): `provider_id = 'credential'` holds the password hash in `password`. */
export const baAccount = pgTable(
  "account",
  {
    id: pk(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references((): AnyPgColumn => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: tstz("access_token_expires_at"),
    refreshTokenExpiresAt: tstz("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("account_provider_account_uq").on(t.providerId, t.accountId), index("account_user_idx").on(t.userId)],
);

/** One-time values Better Auth checks later (reset links, codes). */
export const baVerification = pgTable(
  "verification",
  {
    id: pk(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: tstz("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

/** Authenticator-app (TOTP) setup and backup codes (Better Auth two-factor plugin). The secret and the codes are stored encrypted by the library. */
export const baTwoFactor = pgTable(
  "two_factor",
  {
    id: pk(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references((): AnyPgColumn => user.id, { onDelete: "cascade" }),
    verified: boolean("verified").default(true),
    failedVerificationCount: integer("failed_verification_count").default(0),
    lockedUntil: tstz("locked_until"),
  },
  (t) => [index("two_factor_user_idx").on(t.userId)],
);
