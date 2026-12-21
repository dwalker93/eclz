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
export AUTH_SECRET="e2e-auth-secret-0123456789abcdef0123456789"
export RECEIPT_SECRET="e2e-receipt-secret-0123456789abcdef012345"
export APP_ORIGIN="$E2E_BASE_URL" NEXT_TELEMETRY_DISABLED=1 TZ=Asia/Colombo
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}"
PIDFILE="$ROOT/e2e/.auth/app.pid"

# Stop the app an earlier run of this script started (by its recorded pid), then insist that nothing else is listening on the port.
mkdir -p "$ROOT/e2e/.auth"
if [ -f "$PIDFILE" ]; then pkill -P "$(cat "$PIDFILE")" 2>/dev/null || true; kill "$(cat "$PIDFILE")" 2>/dev/null || true; rm -f "$PIDFILE"; sleep 1; fi
if curl -s -o /dev/null --max-time 2 "$E2E_BASE_URL/"; then
  echo "Refusing: something is already listening on port $PORT, so the browser could reach an app this run did not start." >&2; exit 1
fi

if [ "${KEEP_DB:-0}" != "1" ]; then
  psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS \"$DB_NAME\" WITH (FORCE)" -c "CREATE DATABASE \"$DB_NAME\""
  (cd "$ROOT/packages/db" && bun run scripts/migrate.ts && ORG_NAME="E2E Tuition" ORG_TYPE=institution bun run scripts/seed.ts)
  bun run "$ROOT/e2e/seed/seed.ts"
  rm -rf "$ROOT/e2e/.auth"; mkdir -p "$ROOT/e2e/.auth"   # the authenticator keys belong to the old database
fi
for pkg in drizzle-orm postgres; do ln -sfn "$(readlink -f "$ROOT/packages/db/node_modules/$pkg")" "$ROOT/e2e/node_modules/$pkg"; done
[ "${SKIP_BUILD:-0}" = "1" ] || "$ROOT/e2e/build.sh"

(cd "$ROOT/apps/admin" && nohup bunx next start -p "$PORT" > "$ROOT/e2e/.auth/app.log" 2>&1 & echo $! > "$PIDFILE")
UP=0
for _ in $(seq 1 60); do
  kill -0 "$(cat "$PIDFILE")" 2>/dev/null || { echo "The app exited before it was ready:" >&2; tail -n 20 "$ROOT/e2e/.auth/app.log" >&2; exit 1; }
  if curl -sf -o /dev/null "$E2E_BASE_URL/login"; then UP=1; break; fi
  sleep 1
done
[ "$UP" = "1" ] || { echo "The app did not answer on $E2E_BASE_URL within 60 seconds:" >&2; tail -n 20 "$ROOT/e2e/.auth/app.log" >&2; exit 1; }
rm -rf "$ROOT/e2e/report"
cd "$ROOT/e2e" && bunx playwright test "$@"
