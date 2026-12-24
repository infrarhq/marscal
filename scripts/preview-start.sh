#!/bin/sh
set -eu

: "${INFRAR_APPLICATION_DATA_DIR:?}"
: "${MARSCAL_PUBLIC_URL:?}"
mkdir -p "$INFRAR_APPLICATION_DATA_DIR"
chmod 700 "$INFRAR_APPLICATION_DATA_DIR"
umask 077
if [ ! -s "$INFRAR_APPLICATION_DATA_DIR/cookie-secret" ]; then
  node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))" > "$INFRAR_APPLICATION_DATA_DIR/cookie-secret"
fi
if [ ! -s "$INFRAR_APPLICATION_DATA_DIR/encryption-key" ]; then
  node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))" > "$INFRAR_APPLICATION_DATA_DIR/encryption-key"
fi
export MARSCAL_COOKIE_SECRET="$(cat "$INFRAR_APPLICATION_DATA_DIR/cookie-secret")"
export MARSCAL_ENCRYPTION_KEY="$(cat "$INFRAR_APPLICATION_DATA_DIR/encryption-key")"
export DATABASE_URL=postgres://marscal:marscal@127.0.0.1:55432/marscal
export MARSCAL_EMAIL_LOGIN=true SMTP_HOST=127.0.0.1 SMTP_PORT=1025
export MARSCAL_WEB_DIST="$PWD/apps/web/dist"
export MARSCAL_MIGRATIONS_DIR="$PWD/apps/api/migrations"
export HOST=0.0.0.0 PORT=3000
docker compose up -d --wait postgres mailpit
if [ -n "${INFRAR_PREVIEW_TEST_EMAIL_1:-}" ] && [ -n "${INFRAR_PREVIEW_TEST_EMAIL_2:-}" ]; then
  pnpm exec tsx scripts/preview-team.ts
fi
exec node apps/api/dist/main.js
