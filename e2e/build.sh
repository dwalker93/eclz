#!/usr/bin/env bash
# Production builds of the admin and portal apps for the browser run. Two things in the repo stop `next build` in a sandbox, and this script works around both for
# the build only and always puts the source back (trap):
#   1. app/demo imports a component that does not exist (a real finding, see the report), so the folder is moved aside;
#   2. components/payments/payment-table.tsx (on the delete list, nothing imports it) fails the type check, so it is moved aside too;
#   3. layout.tsx loads Geist from Google Fonts, which a sandbox without internet cannot fetch, so the import is pointed at a local stub.
set -euo pipefail
# Printed receipts in the admin app link to the portal; the address is fixed into the build.
export NEXT_PUBLIC_PORTAL_URL="${NEXT_PUBLIC_PORTAL_URL:-http://localhost:3000}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/apps/admin"
ASIDE="$(mktemp -d)"
WEB="$ROOT/apps/web"
cp "$APP/src/app/layout.tsx" "$ASIDE/layout.tsx"
cp "$WEB/src/app/layout.tsx" "$ASIDE/web-layout.tsx"
restore() {
  cp "$ASIDE/layout.tsx" "$APP/src/app/layout.tsx"
  cp "$ASIDE/web-layout.tsx" "$WEB/src/app/layout.tsx"
  rm -f "$APP/src/app/e2e-fonts.ts" "$WEB/src/app/e2e-fonts.ts"
  if [ -f "$ASIDE/payment-table.tsx" ]; then mv "$ASIDE/payment-table.tsx" "$APP/src/components/payments/payment-table.tsx"; fi
  if [ -d "$ASIDE/demo" ]; then mv "$ASIDE/demo" "$APP/src/app/demo"; fi
  rm -rf "$ASIDE"
}
trap restore EXIT
[ -d "$APP/src/app/demo" ] && [ "${KEEP_DEMO:-0}" != "1" ] && mv "$APP/src/app/demo" "$ASIDE/demo"
[ -f "$APP/src/components/payments/payment-table.tsx" ] && [ "${KEEP_DEMO:-0}" != "1" ] && mv "$APP/src/components/payments/payment-table.tsx" "$ASIDE/payment-table.tsx"
if [ "${LOCAL_FONTS:-1}" = "1" ]; then
  for app in "$APP" "$WEB"; do
    cat > "$app/src/app/e2e-fonts.ts" <<'TS'
const font = (o: { variable?: string; [key: string]: unknown }) => ({ variable: (o.variable ?? "").replace("--", "e2e-"), className: "" })
export const Geist = font
export const Geist_Mono = font
TS
    sed -i 's#from "next/font/google"#from "./e2e-fonts"#' "$app/src/app/layout.tsx"
  done
fi
for app in "$APP" "$WEB"; do
  cd "$app"
  rm -rf .next
  bunx next build
done
