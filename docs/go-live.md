# Go-live checklist

Written 2026-12-31, after `integrations.zip`. Work from top to bottom. Never paste a password, key or connection string into a chat, an issue or a
commit.

## 1. Before anything else

- [ ] Reset the `neondb_owner` password in Neon. A live connection string was once pasted into a chat.
- [ ] Apply every zip in the order delivered, ending `portal-profiles`, `receipt-verify`, `integrations`,
      `review-fixes-20`, `register-duplicates`, `before-launch`.
- [ ] `bun install`
- [ ] Delete the unused files (step 2). **The admin build fails until `payment-table.tsx` is gone.**
- [ ] `git update-index --chmod=+x e2e/run.sh e2e/build.sh`
- [ ] Commit.

## 2. Unused files

Nothing in either app imports these. With all of them removed, both apps built, and the admin and portal type checks and tests passed.
Run from the repository root:

```bash
(cd apps/admin/src && rm \
  assets/svg/facebook-icon.tsx \
  assets/svg/instagram-icon.tsx \
  assets/svg/linkedin-icon.tsx \
  assets/svg/twitter-icon.tsx \
  components/app-footer.tsx \
  components/attendance/mark-attendance-dialog.tsx \
  components/blocks/dropdown-language.tsx \
  components/blocks/product-insights-card.tsx \
  components/blocks/sales-metrics-card.tsx \
  components/blocks/statistics-card.tsx \
  components/blocks/summary-card.tsx \
  components/blocks/total-earning-card.tsx \
  components/courses/course-create-dialog.tsx \
  components/guardians/guardian-form-dialog.tsx \
  components/guardians/guardian-portal-badge.tsx \
  components/payments/payment-filters.tsx \
  components/payments/payment-summary.tsx \
  components/payments/payment-table.tsx \
  components/purchases/purchase-handover-dialog.tsx \
  components/users-roles/assignment-dialog.tsx \
  components/users-roles/user-form-dialog.tsx \
  lib/attendance-data.ts \
  lib/audit-log-data.ts \
  lib/branches-data.ts \
  lib/commissions-data.ts \
  lib/content-data.ts \
  lib/dashboard-data.ts \
  lib/exams-data.ts \
  lib/grade-levels-data.ts \
  lib/guardians-data.ts \
  lib/messages-data.ts \
  lib/notices-data.ts \
  lib/notifications-data.ts \
  lib/payment-methods-data.ts \
  lib/promotions-data.ts \
  lib/purchases-data.ts \
  lib/questions-data.ts \
  lib/receipts-data.ts \
  lib/results-data.ts \
  lib/subjects-data.ts \
  lib/teacher-payouts-data.ts \
  lib/terms-intakes-data.ts \
  lib/timetable-data.ts \
  lib/users-roles-data.ts)
(cd apps/web/src && rm \
  components/empty-state.tsx \
  components/parent-child-context.tsx \
  components/parent-child-switcher.tsx \
  components/portal-status-badge.tsx \
  lib/lecturer-portal-data.ts \
  lib/parent-portal-data.ts \
  lib/student-portal-data.ts)
```

If `apps/admin/src/app/demo` exists in your copy, delete it too: it imports a component that does not exist.

## 3. Database

- [ ] Take a backup or a Neon branch of the database first, and check how far back Neon can restore.
- [ ] Apply the migrations over a **direct** (not pooled) connection:
  `DATABASE_URL_DIRECT=... bun run --cwd packages/db db:migrate`. It applies only what is pending and says how many.

For a **new** database only:

- [ ] `DATABASE_URL=... ORG_NAME="..." ORG_TYPE=institution bun run --cwd packages/db db:seed`
- [ ] `DATABASE_URL=... ADMIN_EMAIL=... ADMIN_PASSWORD='a long password' bun run --cwd packages/auth create-admin`

For a database that **already holds real payments**: payments verified before commission was connected have no commission entries, and none are
added afterwards. `SELECT count(*) FROM commission_entry;` shows whether any exist.

## 4. Cloudflare R2 (uploads)

- [ ] One **private** bucket, and an API token limited to it with Object Read & Write.
- [ ] CORS rule, with your two real addresses:

```json
[{ "AllowedOrigins": ["https://admin.example.com", "https://portal.example.com"], "AllowedMethods": ["PUT"], "AllowedHeaders": ["content-type"] }]
```

- [ ] Lifecycle rule: delete objects under `tmp/` after 1 day.

## 5. Settings (two Vercel projects: `apps/admin` and `apps/web`)

| Setting | Admin | Portal | Notes |
|---|:-:|:-:|---|
| `DATABASE_URL` | yes | yes | Pooled connection string, same database. |
| `AUTH_SECRET` | yes | yes | 32+ characters, **the same in both**. Changing it locks out enrolled authenticators. |
| `RECEIPT_SECRET` | yes | yes | 32+ characters, **the same in both**. Changing it makes earlier receipts fail their check. |
| `APP_ORIGIN` | yes | yes | Each app's own address, for example `https://admin.example.com`. |
| `TRUST_PROXY` | `1` | `1` | Lets sign-in and receipt-check limits count each visitor. |
| `JOB_SECRET` | yes | | 32+ characters. The Worker uses the same value. |
| `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | yes | yes | All four, or uploads are off. |
| `TEXT_LK_API_TOKEN`, `TEXT_LK_SENDER_ID` | yes | yes | Without them no SMS is sent and parents cannot do their first sign-in. |
| `NEXT_PUBLIC_PORTAL_URL` | yes | | The portal's address, printed on receipts. Read at build time. |

- [ ] Do not set `R2_ENDPOINT` or `TEXT_LK_URL`: they are for tests.
- [ ] Keep a copy of `AUTH_SECRET` and `RECEIPT_SECRET` somewhere safe outside Vercel.
- [ ] Settle the portal's address before printing receipts: the QR code carries it.

## 6. Deploy

- [ ] Admin app and portal, from the same commit.
- [ ] Then the Worker: `cd apps/cron && bunx wrangler deploy`, then `bunx wrangler secret put API_URL` (the admin app's address) and
  `bunx wrangler secret put JOB_SECRET`. See `docs/scheduled-jobs.md`.

## 7. First setup in the admin app

- [ ] Sign in and set up the authenticator app.
- [ ] Organization settings: time zone and the modules you use (SMS, lecturer portal, online exams, content store, commissions).
- [ ] Branches, grade levels, subjects, terms, fee structures, courses.
- [ ] Payment methods and each branch's bank accounts.
- [ ] Staff users and roles. Give lecturers their portal access from the Lecturers screen.
- [ ] Notifications: switch SMS on.

## 8. Check it works (with test records, on the real addresses)

- [ ] Integrations: SMS "Set up and on", file storage passes its test, scheduled jobs "Set up".
- [ ] Cloudflare, Worker logs: a run each minute with no error.
- [ ] A parent's first sign-in code arrives by SMS.
- [ ] A parent submits a bank transfer with a slip; staff open the slip and verify it.
- [ ] Print the receipt and scan its QR code with a phone: "Genuine receipt". Void the payment and scan again: "Cancelled".
- [ ] Upload a material as a lecturer and open it as a student.
- [ ] Mark a student absent and see the SMS arrive.
- [ ] Remove or clearly label the test records. Payments and receipts cannot be deleted, so prefer doing this on a Neon branch or a staging copy.

## 9. Known limits to accept or change before families use it

- No online card payments, email or push notifications.
- Staff release exam results by hand.
- Teachers can date a new class up to 7 days back. The office has no limit.
- Someone who is both staff and a teacher needs a second email or username.
- Students restricted for unpaid fees can still message teachers.
- Portal home pages do not show upcoming exams.
- Uploaded files are not scanned for viruses.
