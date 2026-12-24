#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
if [ -f ../../Dockerfile ] && [ -f ../../apps/api/package.json ]; then
  echo "Copy this directory outside the source tree first. See docs/self-hosting.md." >&2
  exit 1
fi
if [ ! -f .env ]; then
  cat > .env <<'SETTINGS'
# A release, for example ghcr.io/infrarhq/marscal:0.3.0, or the tag of your own build.
MARSCAL_IMAGE=
MARSCAL_PUBLIC_URL=
MARSCAL_PORT=3000

# All users with a verified mailbox on an allowed domain can join.
# Comma-separated lists. Use only domains controlled by your organisation.
MARSCAL_EMAIL_LOGIN=true
MARSCAL_EMAIL_LOGIN_DOMAINS=
MARSCAL_ADMIN_EMAILS=

# For SSO only, set MARSCAL_EMAIL_LOGIN=false and fill all four fields.
OIDC_ISSUER=
OIDC_CLIENT_ID=
OIDC_CLIENT_SECRET=
OIDC_ADMIN_GROUPS=

# SMTP is also needed for booking confirmations. Quote literal values with '...'.
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_FROM=
SMTP_USER=
SMTP_PASSWORD=

# Leave empty to restrict embedding to your own site.
MARSCAL_EMBED_ORIGINS=

# Video calls open on the public Jitsi service unless you set your own address.
# It must contain {uuid}, for example 'https://meet.example.org/{uuid}'.
MARSCAL_VIDEO_URL_TEMPLATE=
SETTINGS
  echo "Fill in .env, then run sh setup.sh again."
  exit 0
fi
chmod 600 .env
if ! grep -Eq '^(POSTGRES_PASSWORD|APP_DB_PASSWORD|MARSCAL_(COOKIE_SECRET|ENCRYPTION_KEY|METRICS_TOKEN))=' .env; then
  # Only generate a complete set. Never replace keys on a repeat run.
  tmp=$(mktemp .env.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  cat .env > "$tmp"
  printf '\n# Generated once. Back up this file separately from the database.\n' >> "$tmp"
  for key in POSTGRES_PASSWORD APP_DB_PASSWORD MARSCAL_COOKIE_SECRET MARSCAL_METRICS_TOKEN; do
    value=$(openssl rand -hex 32)
    printf '%s=%s\n' "$key" "$value" >> "$tmp"
  done
  value=$(openssl rand -base64 32)
  printf 'MARSCAL_ENCRYPTION_KEY=%s\n' "$value" >> "$tmp"
  mv "$tmp" .env
fi
docker compose config --quiet
docker compose run --rm --no-deps -T marscal node check.mjs
echo "Configuration checked. Back up .env before starting Marscal."
