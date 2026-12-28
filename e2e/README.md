# Browser run (Playwright)

Runs the real admin and portal apps (production builds, ports 3001 and 3000) against a throwaway PostgreSQL database in Asia/Colombo time. It signs in the way a person does
(password, then the authenticator code) and checks every screen and the write flows against the database.

## Run it

```bash
# once: the browser harness has its own package (it is not a workspace)
cd e2e && npm install && cd ..
# a PostgreSQL server you can create databases on; defaults: localhost:5433, user postgres (PG_HOST, PG_PORT, PG_USER)
e2e/run.sh                      # fresh database, seed, build, start, all specs
SKIP_BUILD=1 e2e/run.sh         # reuse the last build
e2e/run.sh tests/flows-results.spec.ts   # one spec
```

Needs `psql`, `bun`, and Chromium (`PLAYWRIGHT_BROWSERS_PATH`, or run `npx playwright install chromium` once).

## Safety

- `DATABASE_URL` must name a database ending in `_e2e`; `run.sh`, the seed and `lib/db.ts` each refuse anything else. The database is dropped and recreated on every run.
- Never point it at a real or hosted database. The secrets in `run.sh` are fixed test values.
- The seed turns off the gateway, email, SMS and web push modules, so a run sends nothing.

## What is in it

| File | What |
| --- | --- |
| `seed/seed.ts` | Two branches, five staff logins, courses and intakes, six students, a guardian, invoices, payments in several states (through the payment service), today's attendance session, online and paper exams |
| `build.sh` | `next build` with three build-only workarounds, always undone (see the file) |
| `lib/auth.ts` | Enrols each account's authenticator on the first run and signs in with a fresh code afterwards |
| `tests/00-smoke.spec.ts` | Every screen: loads, console and API quiet, seeded rows shown, screenshots at 1366 and 390 px, no sideways scroll |
| `tests/flows-*.spec.ts` | Payments, invoices, attendance, exams, question bank, results, users and roles, account guard, each checked against the database |

File storage is a local stand-in on port 3902 (`lib/fake-r2-cli.ts`) and text.lk one on port 3903 (`lib/fake-sms-cli.ts`), so no Cloudflare or SMS account is needed and nothing leaves the machine. The run refuses to start if the portal port is taken.

Reports, screenshots and the saved sessions go to `e2e/report/` and `e2e/.auth/` (both ignored by git).

## Notes

- The specs run in file order on one database and some build on earlier ones (smoke runs first, before any flow changes the data).
- Attendance dates are today and tomorrow in Colombo, because the app runs on the real clock.
- A fresh database needs fresh authenticator keys: `run.sh` clears `e2e/.auth/` whenever it recreates the database.
