import {
  createDefaultApi,
  firstCodeSms,
  MIN_SECRET_LENGTH,
  r2FromEnv,
} from "@workspace/api"
import { after } from "next/server"
import { getDb } from "@/server/db"

/** The path the API is served under; the route strips it before the API sees the request. */
export const API_BASE_PATH = "/api/v1"

/**
 * The whole API for the admin app, built once per server instance from the environment:
 *   DATABASE_URL     the application database (pooled connection string)
 *   AUTH_SECRET      encrypts authenticator secrets, 32 characters or more; keep it, a new one locks out enrolled authenticators
 *   RECEIPT_SECRET   signs receipts, 32 characters or more; keep it, a new one fails earlier receipts
 *   APP_ORIGIN       the address(es) this app is opened at, comma separated, e.g. https://admin.example.com (default http://localhost:3001 outside production)
 *   TRUST_PROXY      "1" on Vercel, so the sign-in limiter sees the visitor's address from X-Forwarded-For (never without a proxy you control)
 *   R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY   the Cloudflare R2 bucket for uploads; without all four, uploading is off
 *   TEXT_LK_API_TOKEN, TEXT_LK_SENDER_ID   send parents their first sign-in code; without both, first sign-in is off (printed to the log in development)
 *   R2_ENDPOINT      only for testing against a local stand-in
 * Missing or short settings throw an error that names the setting, never its value.
 */
export function createAppApi(
  env: Record<string, string | undefined> = process.env
): ReturnType<typeof createDefaultApi> {
  const production = env.NODE_ENV === "production"
  const missing: string[] = []
  const secret = (name: string) => {
    const v = env[name]
    if (!v || v.length < MIN_SECRET_LENGTH)
      missing.push(`${name} (at least ${MIN_SECRET_LENGTH} characters)`)
    return v ?? ""
  }
  const authSecret = secret("AUTH_SECRET")
  const receiptSecret = secret("RECEIPT_SECRET")
  const origins = (
    env.APP_ORIGIN ?? (production ? "" : "http://localhost:3001")
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
  if (origins.length === 0) missing.push("APP_ORIGIN")
  if (!env.DATABASE_URL) missing.push("DATABASE_URL")
  if (missing.length > 0)
    throw new Error(`Not configured: ${missing.join(", ")}`)
  const storage = r2FromEnv(env)
  const sendSms = firstCodeSms(env)
  return createDefaultApi({
    db: getDb(env.DATABASE_URL),
    authSecret,
    receiptSecret,
    trustedOrigins: origins,
    secureCookie: production,
    trustProxy: env.TRUST_PROXY === "1",
    // The same two settings that give the dispatch job its SMS provider (`server/jobs.ts`).
    smsConfigured: !!(env.TEXT_LK_API_TOKEN && env.TEXT_LK_SENDER_ID),
    // The same test `server/jobs.ts` makes before it accepts a scheduled call.
    jobsConfigured: (env.JOB_SECRET?.length ?? 0) >= MIN_SECRET_LENGTH,
    ...(storage ? { storage } : {}),
    // The code is sent after the answer, so the time taken does not say whether the number is registered.
    ...(sendSms ? { sendSms, defer: after } : {}),
  })
}

/** The request as the API expects it: without the `/api/v1` prefix. */
export function stripBasePath(request: Request): Request {
  const url = new URL(request.url)
  if (
    url.pathname !== API_BASE_PATH &&
    !url.pathname.startsWith(`${API_BASE_PATH}/`)
  )
    return request
  url.pathname = url.pathname.slice(API_BASE_PATH.length) || "/"
  const hasBody = request.method !== "GET" && request.method !== "HEAD"
  return new Request(url, {
    method: request.method,
    headers: request.headers,
    ...(hasBody ? { body: request.body, duplex: "half" } : {}),
  } as RequestInit)
}
