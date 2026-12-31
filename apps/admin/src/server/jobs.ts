import { createJobApp, MIN_JOB_SECRET_LENGTH } from "@workspace/api/jobs"
import { getDb } from "@/server/db"
import { createAccessService, createExamService, createNotificationService, createTextLkSms, type Providers } from "@workspace/domain"

export const JOB_BASE_PATH = "/api/internal/jobs"

/**
 * The scheduled jobs, built once per server instance from the environment:
 *   DATABASE_URL        the application database (pooled connection string)
 *   JOB_SECRET          bearer secret the Cloudflare cron Worker sends, 32 characters or more
 *   TEXT_LK_API_TOKEN, TEXT_LK_SENDER_ID   optional: turn on SMS through text.lk
 * Email and push have no provider wired yet, so queued email and push notifications are marked failed ("no provider") until one is added.
 */
export function createJobHandler(env: Record<string, string | undefined> = process.env) {
  const secret = env.JOB_SECRET
  if (!secret || secret.length < MIN_JOB_SECRET_LENGTH) throw new Error(`JOB_SECRET must be set to at least ${MIN_JOB_SECRET_LENGTH} characters`)
  const db = getDb(env.DATABASE_URL)
  const providers: Providers = {}
  if (env.TEXT_LK_API_TOKEN && env.TEXT_LK_SENDER_ID) {
    providers.sms = createTextLkSms({ apiToken: env.TEXT_LK_API_TOKEN, senderId: env.TEXT_LK_SENDER_ID })
  }
  const access = createAccessService(db)
  const notifications = createNotificationService(db, { providers })
  const exams = createExamService(db)
  const app = createJobApp({
    jobs: {
      dispatchQueued: (input) => notifications.dispatchQueued(input),
      runOverdueJob: () => access.runOverdueJob(),
      runDueSoonJob: () => notifications.runDueSoonJob(),
      finalizeExpiredAttempts: () => exams.finalizeExpiredAttempts(),
    },
    secret,
    basePath: JOB_BASE_PATH,
  })
  return (request: Request) => app.fetch(request)
}
