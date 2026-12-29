import { betterAuth, type BetterAuthPlugin } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { APIError, createAuthEndpoint } from "better-auth/api"
import { twoFactor, username } from "better-auth/plugins"
import { setSessionCookie } from "better-auth/cookies"
import { randomBytes } from "node:crypto"
import { and, eq, gt } from "drizzle-orm"
import * as z from "zod"
import {
  baAccount,
  baSession,
  baTwoFactor,
  baVerification,
  user,
} from "@workspace/db/schema"
import {
  createAccessControlService,
  firstLoginStillValidIn,
  normalizeSriLankaPhone,
  resolveIdentity,
  ServiceError,
  type Db,
} from "@workspace/domain"
import { clear, hit } from "./rate-limit"
import {
  FIRST_CODE_MINUTES,
  firstCodeIdentifier,
  firstCodeMac,
  firstCodeMessage,
  newFirstCode,
} from "./first-code"

type UserRow = typeof user.$inferSelect

const MINUTE = 60_000
const SIGN_IN_ID = { limit: 10, windowMs: 15 * MINUTE }
const SIGN_IN_IP = { limit: 60, windowMs: 15 * MINUTE }
const FIRST_PHONE = { limit: 10, windowMs: 15 * MINUTE }
/** SMS codes: what one number can be sent, which also bounds what an institute pays for. */
const CODE_HOUR = { limit: 3, windowMs: 60 * MINUTE }
const CODE_DAY = { limit: 5, windowMs: 24 * 60 * MINUTE }
const CODE_IP = { limit: 20, windowMs: 60 * MINUTE }
const CODE_GUESSES = { limit: 5, windowMs: FIRST_CODE_MINUTES * MINUTE }
const FIRST_IP = { limit: 30, windowMs: 15 * MINUTE }
const PHONE_LIKE = /^[\d\s+()-]{9,}$/
/** How many password checks a failed sign-in costs: an identifier can name two accounts only when it looks like a phone number. */
const passwordCheckBudget = (identifier: string) =>
  PHONE_LIKE.test(identifier.trim()) ? 2 : 1

/**
 * The sign-in counter key. Phone numbers are canonical, so `0771234567` and `077 1234567` share one counter, the same canonical form the
 * lookup uses. Emails are case-insensitive; a username keeps its case because username lookup is case-sensitive.
 */
export function signInKey(raw: string): string {
  const id = raw.trim().slice(0, 200)
  if (id.includes("@")) return `signin:id:${id.toLowerCase()}`
  if (PHONE_LIKE.test(id))
    return `signin:id:phone:${normalizeSriLankaPhone(id) ?? id.replace(/\D/g, "")}`
  return `signin:id:user:${id}`
}

/** The failure counter of one account, shared by every identifier that reaches it. */
export const accountSignInKey = (userId: string) => `signin:acct:${userId}`

export interface BetterAuthOptions {
  /** Server secret (32 characters or more): signs cookies and encrypts authenticator secrets. Keep it in the environment. Changing it signs everyone out and locks out enrolled authenticators. */
  secret: string
  /** The address the app is served at, e.g. https://admin.example.com. */
  baseURL: string
  /** Origins allowed to call it (defaults to `baseURL`). */
  trustedOrigins?: string[]
  /** Cookies marked Secure and `__Secure-` prefixed. Default true; false only for local http. */
  secureCookie?: boolean
  cookiePrefix?: string
  issuer?: string
  /** Sends a parent's first sign-in code. Without it first sign-in is switched off: it never falls back to the phone number alone. */
  sendSms?: (message: { to: string; body: string }) => Promise<void>
  /**
   * Runs the sending after the answer has gone out, so that how long the request took does not say whether the number is registered. It must keep the
   * server alive until the work ends (Next's `after`). Without it the request waits for the send.
   */
  defer?: (work: () => Promise<void>) => void
  /** Session length for staff (admin portal). */
  staffSessionHours?: number
  /** Session length for everyone else. */
  sessionDays?: number
  /**
   * The visitor's address, for the sign-in limiter. Called with the request headers; the default reads `x-sms-client-ip`, a header the API layer sets itself
   * from the connection (and removes from incoming requests), never one a visitor can choose.
   */
  clientIp?: (headers: Headers | undefined) => string | null
  now?: () => Date
}

const invalid = () =>
  new APIError("UNAUTHORIZED", {
    code: "INVALID_CREDENTIALS",
    message: "Wrong sign-in details.",
  })

/**
 * Better Auth over our database, with the rules of this project added:
 * - `POST /sign-in/identifier` takes an email, a username or a parent's phone number plus the password. It is limited per address, per identifier and
 *   per account (the account's count is shared by every way of naming it), and every failure is the same `INVALID_CREDENTIALS` and costs the same time.
 *   It hands over to Better Auth's own username or email sign-in, so a user with an authenticator gets `twoFactorRedirect` and no session until the code is verified.
 * - A session is only created for an active user, and lasts as long as the user's portals say (staff: hours; everyone else: days).
 * The app calls `auth.api`; Better Auth's own HTTP router is never mounted.
 */
export function createBetterAuth(db: Db, o: BetterAuthOptions) {
  if (o.secret.length < 32)
    throw new Error("secret must be at least 32 characters.")
  const now = () => (o.now ?? (() => new Date()))()
  const clientIp = o.clientIp ?? ((h) => h?.get("x-sms-client-ip") ?? null)
  let dummyHash: Promise<string> | undefined

  // Better Auth's own sign-in endpoints, reached through `auth.api` once it exists (the plugin below is built before it).
  let signInWith!: (
    kind: "username" | "email",
    value: string,
    password: string,
    headers: Headers | undefined
  ) => Promise<Response>

  /**
   * Every account the identifier can name that could sign in. An email names one. A phone-looking identifier names the one active parent account with that
   * phone and a password, and also the account whose username is exactly that text (a numeric username is legal), so both are tried.
   */
  async function findCandidates(raw: string): Promise<UserRow[]> {
    const id = raw.trim()
    if (!id || id.length > 200) return []
    const withPassword = async (rows: UserRow[]) => {
      const out: UserRow[] = []
      for (const r of rows) {
        if (r.status !== "active") continue
        const [a] = await db
          .select({ id: baAccount.id })
          .from(baAccount)
          .where(eq(baAccount.userId, r.id))
        if (a) out.push(r)
      }
      return out
    }
    if (id.includes("@"))
      return withPassword(
        await db.select().from(user).where(eq(user.email, id.toLowerCase()))
      )
    const out: UserRow[] = []
    if (PHONE_LIKE.test(id)) {
      const phone = normalizeSriLankaPhone(id)
      if (phone) {
        const rows = await withPassword(
          await db.select().from(user).where(eq(user.phone, phone))
        )
        if (rows.length === 1) out.push(rows[0]!)
      }
    }
    for (const r of await withPassword(
      await db.select().from(user).where(eq(user.username, id))
    ))
      if (!out.some((x) => x.id === r.id)) out.push(r)
    return out
  }

  const identifierSignIn = createAuthEndpoint(
    "/sign-in/identifier",
    {
      method: "POST",
      body: z.object({ identifier: z.string(), password: z.string() }),
    },
    async (c) => {
      const { identifier, password } = c.body
      const ip = clientIp(c.headers)
      const at = now()
      const limited = async <T>(fn: () => Promise<T>): Promise<T> => {
        try {
          return await fn()
        } catch (e) {
          if (e instanceof ServiceError && e.code === "rate_limited")
            throw new APIError("TOO_MANY_REQUESTS", {
              code: "RATE_LIMITED",
              message: "Too many attempts. Try again later.",
            })
          throw e
        }
      }
      if (ip) await limited(() => hit(db, `signin:ip:${ip}`, SIGN_IN_IP, at))
      const idKey = signInKey(identifier)
      await limited(() => hit(db, idKey, SIGN_IN_ID, at))

      const candidates = await findCandidates(identifier)
      let tried = 0
      let throttled = false
      for (const cand of candidates) {
        // Each account has its own failure count, whatever the identifier that reached it. A locked account is skipped, so it cannot stop the owner of the other
        // account the identifier names from signing in.
        try {
          await hit(db, accountSignInKey(cand.id), SIGN_IN_ID, at)
        } catch (e) {
          if (e instanceof ServiceError && e.code === "rate_limited") {
            throttled = true
            continue
          }
          throw e
        }
        tried++
        // The stored credential as it is before the password is checked. Better Auth checks the password and makes the session as separate steps, so a reset or
        // change that commits in between (a same-password change included: it still ends the sessions it knew of and stores a new hash) must not leave this
        // session standing. Compared below, under the user-row lock those changes hold until they commit.
        const [credBefore] = await db
          .select({ password: baAccount.password })
          .from(baAccount)
          .where(
            and(
              eq(baAccount.userId, cand.id),
              eq(baAccount.providerId, "credential")
            )
          )
        const res = await (
          cand.username
            ? signInWith("username", cand.username, password, c.headers)
            : signInWith("email", cand.email!, password, c.headers)
        ).catch((e: unknown) => {
          if (e instanceof APIError) return null
          throw e
        })
        if (res && res.ok) {
          const made = (await res
            .clone()
            .json()
            .catch(() => null)) as { token?: string } | null
          if (made?.token) {
            const unchanged = await db.transaction(async (tx) => {
              await tx
                .select({ id: user.id })
                .from(user)
                .where(eq(user.id, cand.id))
                .for("update")
              const [now_] = await tx
                .select({ password: baAccount.password })
                .from(baAccount)
                .where(
                  and(
                    eq(baAccount.userId, cand.id),
                    eq(baAccount.providerId, "credential")
                  )
                )
              // The sign-in resolves the identifier again, so after a username or email change it can land on another user than `cand`. That session
              // is not this account's: it is ended too, and this account does not count as signed in.
              const [made_] = await tx
                .select({ userId: baSession.userId })
                .from(baSession)
                .where(eq(baSession.token, made.token!))
              const same =
                !!credBefore?.password &&
                !!now_?.password &&
                now_.password === credBefore.password &&
                made_?.userId === cand.id
              if (!same)
                await tx
                  .delete(baSession)
                  .where(eq(baSession.token, made.token!))
              return same
            })
            // The password that was checked is no longer the stored one: no session, and this account does not count as signed in.
            if (!unchanged) continue
          }
          await clear(db, accountSignInKey(cand.id))
          // The input counter is cleared only when the identifier named this one account; for an identifier that names two, a success proves nothing about the other.
          if (candidates.length === 1) await clear(db, idKey)
          return res
        }
      }
      if (throttled)
        throw new APIError("TOO_MANY_REQUESTS", {
          code: "RATE_LIMITED",
          message: "Too many attempts. Try again later.",
        })
      // A failure costs the same password work whatever the identifier matched: unused checks are made against a throwaway hash.
      dummyHash ??= c.context.password.hash("not-a-real-password")
      const dummy = await dummyHash
      for (let i = tried; i < passwordCheckBudget(identifier); i++)
        await c.context.password.verify({ hash: dummy, password })
      throw invalid()
    }
  )

  const acl = createAccessControlService(db)

  const limited = async (fn: () => Promise<void>) => {
    try {
      await fn()
    } catch (e) {
      if (e instanceof ServiceError && e.code === "rate_limited")
        throw new APIError("TOO_MANY_REQUESTS", {
          code: "RATE_LIMITED",
          message: "Too many attempts. Try again later.",
        })
      throw e
    }
  }
  const phoneKey = (phone: string | null, raw: string) =>
    phone ?? raw.replace(/\D/g, "").slice(0, 20)

  /**
   * Sends a parent's first sign-in code. The answer is the same whether or not the number belongs to a parent who may sign in this way, and the limits
   * are counted per number before the lookup, so neither tells anything about who is registered.
   */
  const firstCode = createAuthEndpoint(
    "/sign-in/first-code",
    { method: "POST", body: z.object({ phone: z.string() }) },
    async (c) => {
      const send = o.sendSms
      if (!send)
        throw new APIError("FORBIDDEN", {
          code: "SMS_OFF",
          message: "SMS is not set up.",
        })
      const ip = clientIp(c.headers)
      const at = now()
      const phone = normalizeSriLankaPhone(c.body.phone)
      if (!phone)
        throw new APIError("BAD_REQUEST", {
          code: "INVALID_PHONE",
          message: "That is not a phone number.",
        })
      if (ip) await limited(() => hit(db, `firstcode:ip:${ip}`, CODE_IP, at))
      await limited(() => hit(db, `firstcode:hour:${phone}`, CODE_HOUR, at))
      await limited(() => hit(db, `firstcode:day:${phone}`, CODE_DAY, at))
      const found = await acl.findFirstLoginUser({ phone })
      if (!found) return c.json({ ok: true })
      const code = newFirstCode()
      const stored = await db.transaction(async (tx) => {
        const [u] = await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, found.userId))
          .for("update")
        if (!u || !(await firstLoginStillValidIn(tx, u.id, phone))) return false
        // One live code per parent: a new one ends the one before.
        await tx
          .delete(baVerification)
          .where(eq(baVerification.identifier, firstCodeIdentifier(u.id)))
        await tx.insert(baVerification).values({
          identifier: firstCodeIdentifier(u.id),
          value: firstCodeMac(o.secret, u.id, phone, code),
          expiresAt: new Date(at.getTime() + FIRST_CODE_MINUTES * MINUTE),
        })
        return true
      })
      if (stored) {
        const work = async () => {
          try {
            await send({ to: phone, body: firstCodeMessage(code) })
          } catch (e) {
            // Failing the request would say that this number is registered. The provider's words are not logged: they may repeat the number or
            // the code in a form no mask would catch.
            console.error(
              `first sign-in code was not sent (${e instanceof Error ? e.name : "unknown error"})`
            )
          }
        }
        if (o.defer) o.defer(work)
        else await work()
      }
      return c.json({ ok: true })
    }
  )

  /**
   * A parent's first sign-in: the phone number and the code sent to it, possible only while the account has no password. The session it gives is
   * restricted to "set a password" by the service (`restriction`), so it opens nothing else. The session is made under the user-row lock, after the
   * lookup's conditions are checked again, because the lookup ran before the lock and a credential change or a phone change may have got in between.
   */
  const firstLogin = createAuthEndpoint(
    "/sign-in/first-login",
    {
      method: "POST",
      body: z.object({ phone: z.string(), code: z.string() }),
    },
    async (c) => {
      const ip = clientIp(c.headers)
      const at = now()
      const phone = normalizeSriLankaPhone(c.body.phone)
      // One answer for a wrong, old, used or never-sent code, and for a number that may not sign in this way.
      const badCode = () =>
        new APIError("UNAUTHORIZED", {
          code: "INVALID_CODE",
          message: "That code is wrong or has expired.",
        })
      if (ip) await limited(() => hit(db, `first:ip:${ip}`, FIRST_IP, at))
      await limited(() =>
        hit(db, `first:phone:${phoneKey(phone, c.body.phone)}`, FIRST_PHONE, at)
      )
      const found = await acl.findFirstLoginUser({ phone: c.body.phone })
      // With no sender there is no first sign-in, not even with a code sent before it was switched off.
      if (!o.sendSms || !found || !phone) throw badCode()
      const [sent] = await db
        .select({ id: baVerification.id })
        .from(baVerification)
        .where(eq(baVerification.identifier, firstCodeIdentifier(found.userId)))
      if (!sent) throw badCode()
      try {
        // Counted outside the transaction below, so a wrong guess stays counted.
        await hit(db, `first:code:${sent.id}`, CODE_GUESSES, at)
      } catch (e) {
        if (!(e instanceof ServiceError && e.code === "rate_limited")) throw e
        await db.delete(baVerification).where(eq(baVerification.id, sent.id))
        throw badCode()
      }
      const mac = firstCodeMac(
        o.secret,
        found.userId,
        phone,
        c.body.code.replace(/\s+/g, "")
      )
      const made = await db.transaction(async (tx) => {
        const [u] = await tx
          .select()
          .from(user)
          .where(eq(user.id, found.userId))
          .for("update")
        if (!u || u.status !== "active") throw badCode()
        const identity = await resolveIdentity(tx, u.id)
        if (
          !identity?.active ||
          !(await firstLoginStillValidIn(tx, u.id, phone))
        )
          throw badCode()
        // Deleting is the check: the code works once.
        const used = await tx
          .delete(baVerification)
          .where(
            and(
              eq(baVerification.id, sent.id),
              eq(baVerification.value, mac),
              gt(baVerification.expiresAt, at)
            )
          )
          .returning({ id: baVerification.id })
        if (used.length === 0) throw badCode()
        const hours = identity.portals.admin
          ? (o.staffSessionHours ?? 12)
          : (o.sessionDays ?? 30) * 24
        const [row] = await tx
          .insert(baSession)
          .values({
            userId: u.id,
            token: randomBytes(32).toString("base64url"),
            expiresAt: new Date(at.getTime() + hours * 3_600_000),
            ipAddress: ip,
            userAgent: c.headers?.get("user-agent")?.slice(0, 300) ?? null,
          })
          .returning()
        await tx.update(user).set({ lastLoginAt: at }).where(eq(user.id, u.id))
        return { row: row!, u }
      })
      await setSessionCookie(c, {
        session: made.row as never,
        user: made.u as never,
      })
      return c.json({ ok: true })
    }
  )

  const ourRules = {
    id: "sms-sign-in",
    endpoints: {
      signInIdentifier: identifierSignIn,
      signInFirstCode: firstCode,
      signInFirstLogin: firstLogin,
    },
  } satisfies BetterAuthPlugin

  const auth = betterAuth({
    secret: o.secret,
    baseURL: o.baseURL,
    trustedOrigins: o.trustedOrigins ?? [o.baseURL],
    database: drizzleAdapter(db as never, {
      provider: "pg",
      schema: {
        user,
        session: baSession,
        account: baAccount,
        verification: baVerification,
        twoFactor: baTwoFactor,
      },
    }),
    advanced: {
      database: { generateId: "uuid" },
      cookiePrefix: o.cookiePrefix ?? "sms",
      ...(o.secureCookie === undefined
        ? {}
        : { useSecureCookies: o.secureCookie }),
    },
    // Accounts are made by our own code (staff, lecturers, students, guardians), never by a visitor.
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 200,
    },
    // A session's end is fixed when it is made (staff 12 hours, others 30 days); using it never extends it.
    session: {
      disableSessionRefresh: true,
      expiresIn: (o.sessionDays ?? 30) * 86_400,
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            // Only an active user gets a session (`identity.active` is the user's status), and its length follows the portals the user has.
            const identity = await resolveIdentity(db, session.userId)
            if (!identity?.active) return false
            const hours = identity.portals.admin
              ? (o.staffSessionHours ?? 12)
              : (o.sessionDays ?? 30) * 24
            return {
              data: {
                ...session,
                expiresAt: new Date(now().getTime() + hours * 3_600_000),
              },
            }
          },
          after: async (session) => {
            await db
              .update(user)
              .set({ lastLoginAt: now() })
              .where(eq(user.id, session.userId))
          },
        },
      },
    },
    plugins: [
      // Usernames are what our own code stores: case-sensitive, trimmed, any non-blank text up to 200 characters (parent logins are `parent-<phone>`).
      username({
        // Better Auth's own length check (default 3 to 30) runs before the validator below, so the contract is set on it too.
        minUsernameLength: 1,
        maxUsernameLength: 200,
        usernameNormalization: (u) => u.trim(),
        displayUsernameNormalization: false,
        usernameValidator: (u) => u.trim().length > 0 && u.length <= 200,
      }),
      // Five wrong codes end a challenge; ten in a row lock the account's second step for 15 minutes (Better Auth's own counters).
      twoFactor({
        issuer: o.issuer ?? "Student Management",
        accountLockout: { maxFailedAttempts: 10, durationSeconds: 900 },
      }),
      ourRules,
    ],
  })

  signInWith = (kind, value, password, headers) =>
    kind === "username"
      ? (auth.api.signInUsername({
          body: { username: value, password },
          headers,
          asResponse: true,
        }) as Promise<Response>)
      : (auth.api.signInEmail({
          body: { email: value, password },
          headers,
          asResponse: true,
        }) as Promise<Response>)

  return auth
}

export type SmsAuth = ReturnType<typeof createBetterAuth>
