#!/usr/bin/env bash
# Browser run: fresh database, seed, production build, start, Playwright. From the repo root: e2e/run.sh [playwright args]
#   SKIP_BUILD=1   reuse the last build            KEEP_DB=1   do not recreate the database
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PG_HOST="${PG_HOST:-localhost}"; PG_PORT="${PG_PORT:-5433}"; PG_USER="${PG_USER:-postgres}"
export DATABASE_URL="${DATABASE_URL:-postgres://$PG_USER@$PG_HOST:$PG_PORT/eclz_e2e}"
# The database is read from the URL's path, never matched against the whole string; this is the only database the run may create, migrate or touch.
read -r DB_NAME ADMIN_URL < <(bun "$ROOT/e2e/lib/dburl-cli.ts" "$DATABASE_URL")
# The migrator prefers a non-empty DATABASE_URL_DIRECT, so an inherited one would send migrations to another database. Pin it to the checked URL.
export DATABASE_URL_DIRECT="$DATABASE_URL"
# The app under test is the one this script starts, on this address; an inherited override must not point the browser, or the sign-in helper, elsewhere.
PORT=3001
export E2E_BASE_URL="http://localhost:$PORT"
# No job secret, even if one is inherited or in an .env file: the Integrations screen is tested as "Not set up".
export JOB_SECRET=""
export AUTH_SECRET="e2e-auth-secret-0123456789abcdef0123456789"
export RECEIPT_SECRET="e2e-receipt-secret-0123456789abcdef012345"
export APP_ORIGIN="$E2E_BASE_URL" NEXT_TELEMETRY_DISABLED=1 TZ=Asia/Colombo
# SMS settings, so the Notifications screen offers the SMS switch and parents get a sign-in code. Codes go to a local stand-in (e2e/lib/fake-sms-cli.ts);
# the dispatch job is never called in this run.
SMS_PORT=3903
export TEXT_LK_API_TOKEN="e2e-token" TEXT_LK_SENDER_ID="E2E" TEXT_LK_URL="http://localhost:$SMS_PORT/send"
export E2E_SMS_FILE="$ROOT/e2e/.auth/sms.jsonl"
# File storage is a local stand-in (e2e/lib/fake-r2-cli.ts). All five are set here, so no real bucket in the environment is ever written to.
R2_PORT=3902
export R2_ACCOUNT_ID="e2e" R2_BUCKET="e2e" R2_ACCESS_KEY_ID="e2e" R2_SECRET_ACCESS_KEY="e2e-storage-secret" R2_ENDPOINT="http://localhost:$R2_PORT"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}"
PIDFILE="$ROOT/e2e/.auth/app.pid"
# The portal app, started beside the admin app for the student and parent flows.
WEB_PORT=3000
export E2E_WEB_URL="http://localhost:$WEB_PORT"
WEB_PIDFILE="$ROOT/e2e/.auth/web.pid"

. "$ROOT/e2e/lib/app.sh"

# Stop the app an earlier run of this script started (only if the recorded pid is still that process), then insist that nothing else is listening on the port.
mkdir -p "$ROOT/e2e/.auth"
stop_recorded_app "$PIDFILE"
stop_recorded_app "$WEB_PIDFILE"
if curl -s -o /dev/null --max-time 2 "$E2E_WEB_URL/"; then
  echo "Refusing: something is already listening on port $WEB_PORT." >&2; exit 1
fi
if curl -s -o /dev/null --max-time 2 "$E2E_BASE_URL/"; then
  echo "Refusing: something is already listening on port $PORT, so the browser could reach an app this run did not start." >&2; exit 1
fi

# Linked before anything that imports them: the seed does, so a fresh checkout needs the links first.
for pkg in drizzle-orm postgres; do ln -sfn "$(readlink -f "$ROOT/packages/db/node_modules/$pkg")" "$ROOT/e2e/node_modules/$pkg"; done
if [ "${KEEP_DB:-0}" != "1" ]; then
  psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS \"$DB_NAME\" WITH (FORCE)" -c "CREATE DATABASE \"$DB_NAME\""
  (cd "$ROOT/packages/db" && bun run scripts/migrate.ts && ORG_NAME="E2E Tuition" ORG_TYPE=institution bun run scripts/seed.ts)
  bun run "$ROOT/e2e/seed/seed.ts"
  rm -rf "$ROOT/e2e/.auth"; mkdir -p "$ROOT/e2e/.auth"   # the authenticator keys belong to the old database
fi
[ "${SKIP_BUILD:-0}" = "1" ] || "$ROOT/e2e/build.sh"

if curl -s -o /dev/null --max-time 2 "$R2_ENDPOINT/"; then
  echo "Refusing: something is already listening on port $R2_PORT." >&2; exit 1
fi
bun "$ROOT/e2e/lib/fake-r2-cli.ts" "$R2_PORT" > "$ROOT/e2e/.auth/storage.log" 2>&1 &
STORAGE_PID=$!
trap "kill $STORAGE_PID 2>/dev/null || true" EXIT
if curl -s -o /dev/null --max-time 2 "http://localhost:$SMS_PORT/"; then
  echo "Refusing: something is already listening on port $SMS_PORT." >&2; exit 1
fi
bun "$ROOT/e2e/lib/fake-sms-cli.ts" "$SMS_PORT" "$E2E_SMS_FILE" > "$ROOT/e2e/.auth/sms.log" 2>&1 &
SMS_PID=$!
trap "kill $STORAGE_PID $SMS_PID 2>/dev/null || true" EXIT

(cd "$ROOT/apps/admin" && { nohup bunx next start -p "$PORT" > "$ROOT/e2e/.auth/app.log" 2>&1 & record_app "$!" "$PIDFILE"; })
wait_until_ready "$E2E_BASE_URL/login" "$(head -n 1 "$PIDFILE")" 60 "$ROOT/e2e/.auth/app.log"
(cd "$ROOT/apps/web" && { APP_ORIGIN="$E2E_WEB_URL" nohup bunx next start -p "$WEB_PORT" > "$ROOT/e2e/.auth/web.log" 2>&1 & record_app "$!" "$WEB_PIDFILE"; })
wait_until_ready "$E2E_WEB_URL/sign-in" "$(head -n 1 "$WEB_PIDFILE")" 60 "$ROOT/e2e/.auth/web.log"
rm -rf "$ROOT/e2e/report"
cd "$ROOT/e2e" && bunx playwright test "$@"
