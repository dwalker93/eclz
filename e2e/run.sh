#!/usr/bin/env bash
# Browser run: fresh database, seed, production build, start, Playwright. From the repo root: e2e/run.sh [playwright args]
#   SKIP_BUILD=1   reuse the last build            KEEP_DB=1   do not recreate the database
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PG_HOST="${PG_HOST:-localhost}"; PG_PORT="${PG_PORT:-5433}"; PG_USER="${PG_USER:-postgres}"
export DATABASE_URL="${DATABASE_URL:-postgres://$PG_USER@$PG_HOST:$PG_PORT/eclz_e2e}"
case "$DATABASE_URL" in *_e2e|*_e2e\?*) ;; *) echo "Refusing: DATABASE_URL must name a database ending in _e2e." >&2; exit 1;; esac
export AUTH_SECRET="e2e-auth-secret-0123456789abcdef0123456789"
export RECEIPT_SECRET="e2e-receipt-secret-0123456789abcdef012345"
export APP_ORIGIN="http://localhost:3001" NEXT_TELEMETRY_DISABLED=1 TZ=Asia/Colombo
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}"
DB_NAME="${DATABASE_URL##*/}"; ADMIN_URL="${DATABASE_URL%/*}/postgres"

if [ "${KEEP_DB:-0}" != "1" ]; then
  psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $DB_NAME WITH (FORCE)" -c "CREATE DATABASE $DB_NAME"
  (cd "$ROOT/packages/db" && bun run scripts/migrate.ts && ORG_NAME="E2E Tuition" ORG_TYPE=institution bun run scripts/seed.ts)
  bun run "$ROOT/e2e/seed/seed.ts"
  rm -rf "$ROOT/e2e/.auth"   # the authenticator keys belong to the old database
fi
mkdir -p "$ROOT/e2e/.auth"
for pkg in drizzle-orm postgres; do ln -sfn "$(readlink -f "$ROOT/packages/db/node_modules/$pkg")" "$ROOT/e2e/node_modules/$pkg"; done
[ "${SKIP_BUILD:-0}" = "1" ] || "$ROOT/e2e/build.sh"
pkill -f "next start -p 3001" 2>/dev/null || true
(cd "$ROOT/apps/admin" && nohup bunx next start -p 3001 > "$ROOT/e2e/.auth/app.log" 2>&1 &)
for _ in $(seq 1 30); do curl -sf -o /dev/null http://localhost:3001/login && break; sleep 1; done
rm -rf "$ROOT/e2e/report"
cd "$ROOT/e2e" && bunx playwright test "$@"
