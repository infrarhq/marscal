# Self-hosting Marscal

One organisation runs on one HTTPS origin. The application image serves the
web app, API and worker. Postgres stores all persistent application data.
There is no licence server, cloud account or Infrar credential to configure.
The Compose file in the repository root is for development. Do not use it, or its
mock identity provider, for this installation.

## Install

You need Docker with Compose v2 supporting `--wait`, OpenSSL, a dedicated host with
persistent storage, a DNS name and an SMTP relay. Run commands as the operator who
controls Docker.

Every [release](https://github.com/infrarhq/marscal/releases) has a public image for AMD64
and ARM64. Take the deployment files from the same version:

```sh
version=0.1.3    # the release you want to run
git clone --depth 1 --branch "v$version" https://github.com/infrarhq/marscal.git
mkdir -m 700 marscal-instance
cp marscal/deploy/self-hosted/{compose.yaml,check.mjs,init.sql,setup.sh,Caddyfile} marscal-instance/
cd marscal-instance
sh setup.sh
```

The image is `ghcr.io/infrarhq/marscal:0.1.3`, with the version you chose. To build it
yourself instead, use a clean checkout of a reviewed revision, without secrets, backups or
a live installation inside it, and run in the repository root:

```sh
docker build -t "marscal:$(git rev-parse --short=12 HEAD)" .
```

Use Bash for the copy command. The first run creates a private `.env` template.
Edit it with a local editor. Do not source the file. Use single quotes around
literal values containing dollar signs or spaces. Start from a clean shell:
exported variables override Compose settings.

* Set `MARSCAL_IMAGE` to the image above and `MARSCAL_PUBLIC_URL` to the exact
  HTTPS origin, for example `https://cal.example.org`, without a trailing slash,
  credentials, query, path or fragment. Do not install under a subpath.
* Set `SMTP_HOST`, `SMTP_PORT`, a verified `SMTP_FROM` and, when needed,
  `SMTP_USER` and `SMTP_PASSWORD`. Use `SMTP_SECURE=true` for implicit TLS
  (typically port 465). For STARTTLS use false and a relay enforcing TLS.
  This package requires SMTP even for SSO, so confirmations are not silently lost.
* **Email:** keep `MARSCAL_EMAIL_LOGIN=true`. Set `MARSCAL_EMAIL_LOGIN_DOMAINS`
  to organisation-controlled domains and `MARSCAL_ADMIN_EMAILS` to at least
  one mailbox in those domains. Use comma-separated lists. Everyone who can
  read a mailbox in those domains can register, not just invited people.
  Never allow a public mailbox provider. The restriction also applies to
  invitations, not guests booking appointments. Removing an address from the
  admin list does not revoke a role already granted. Review roles in Members.
* **OIDC:** set `MARSCAL_EMAIL_LOGIN=false` for SSO only. Set `OIDC_ISSUER`
  (HTTPS), `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `OIDC_ADMIN_GROUPS`.
  Restrict the client to authorised users at the provider. Admin groups
  determine privileges, not admission. Register `/api/auth/callback` and
  post-logout `/login` on the public origin. Ensure verified email and the
  groups claim are returned. Override `OIDC_SCOPES` and `OIDC_GROUPS_CLAIM`
  if needed. Test a member and an administrator. Both login methods can be
  enabled, but accounts do not merge by email. See [authentication](authentication.md)
  before changing an active provider.
* **Video calls:** events with a generated link use the public Jitsi service at
  `meet.jit.si`, outside your installation. To use your own, set
  `MARSCAL_VIDEO_URL_TEMPLATE`, for example `'https://meet.example.org/{uuid}'`.
* Embedding is same-origin unless you set `MARSCAL_EMBED_ORIGINS` to trusted
  origins. For optional integrations, add only the required environment
  variables to the application service. See [Configuration](configuration.md).

```sh
sh setup.sh
# Save the resulting .env in encrypted storage before continuing.
docker compose up -d --wait
docker compose ps
curl -fsS http://127.0.0.1:3000/healthz
```

The second run generates database passwords, signing and encryption keys
and a metrics token. Repeating setup keeps them. Do not regenerate them on
an existing installation. The setup checks settings, not mail delivery,
provider claims or DNS. The database has no published port. On a new volume
Postgres creates an application role without cluster administration rights.
Marscal applies migrations at startup. Keep the directory name (Compose
project) stable or use the same explicit project name for every operation.

## HTTPS and acceptance

Run Caddy **on the host**, replace the hostname in the supplied Caddyfile,
match the loopback port if changed, and load it with your service manager.
Point DNS at this host and allow inbound TCP 80 and 443 only for web traffic.
Do not expose port 3000 or run untrusted clients on the host. Marscal trusts
the proxy in front of it. The example uses one trusted edge, replaces forwarded
headers and blocks public metrics. With more proxies, set `MARSCAL_TRUSTED_PROXIES`.
Restrict proxy and application log access and redact query strings, which
can contain guest tokens. Use the generated bearer token for private scraping.

1. Check that the public `/healthz` answers with `ok: true`, `/login` serves
   the app, and anonymous public `/metrics` is refused.
2. Sign in with the intended administrator and confirm access to Organization.
   For email, request a code and use the latest message. Check an unrelated
   domain cannot register. For OIDC, check both role assignments.
3. Publish a personal event, book an available slot as a guest in a separate
   session, verify both inboxes and the guest manage link, then check the
   slot cannot be booked again. Restart and confirm the same booking remains.
4. Rehearse a restore before admitting real users. Check existing encrypted
   integrations and a guest link as well as a fresh sign-in.

If startup fails, check `docker compose ps`, local logs and the configured
origin. Do not share raw logs, dumps, `.env` or expanded Compose output.
A healthy database does not prove that the relay accepts the sender.

## Backup and recovery

Schedule encrypted off-host backups and regular restore drills. Preserve the
exact image and deployment files plus a separate encrypted copy of `.env`,
especially `MARSCAL_ENCRYPTION_KEY`. A database dump alone cannot recover
encrypted credentials or reproduce signed guest links. Treat dumps as sensitive.

From the live instance directory, with a private backup directory outside it:

```sh
set -eu
umask 077
file="../backups/marscal-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose exec -T postgres pg_dump -U marscal -Fc marscal > "$file.partial"
docker compose exec -T postgres pg_restore --list < "$file.partial" >/dev/null
mv "$file.partial" "$file"
```

For recovery use an **empty** project on an isolated host, with the original
deployment files, image and restored `.env`. Do not reuse the live volume.
For a drill, isolate outbound traffic and use a local mail sink before running
the worker. Never let two workers process copies of real pending jobs.

```sh
set -eu
sh setup.sh
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore -U marscal --exit-on-error --no-owner -d marscal < /private/backup.dump
docker compose up -d --wait
```

Verify the restored bookings and credentials before routing traffic. If
restore fails, keep the original volume intact and retry in a fresh project.
Never run `docker compose down -v` on an installation you want to keep.

## Upgrade and rollback

Rehearse with disposable data first. Choose the new release, or build the
new revision under a new tag. Enter maintenance, stop the application with `docker compose stop marscal`,
take a final dump and preserve the original files, image and configuration.
Review release and migration notes, update deployment files in place, keep
the same keys and change only the image reference and required settings.
Run `sh setup.sh`, then `docker compose up -d --wait`. Repeat acceptance before
reopening access. Upgrade Postgres major versions separately via dump and restore.
If a migration ran, do not assume the previous binary can read the new schema.
Restore the pre-upgrade dump with the old image and settings in a fresh project.
Reconcile writes made after the snapshot before switching traffic.

## Disposable verification

From the repository root with Node 24, OpenSSL and a local Docker daemon:

```sh
docker build -t marscal:candidate .
node deploy/self-hosted/smoke.mjs marscal:candidate
# To exercise an actual upgrade, also supply a trusted previous local build:
node deploy/self-hosted/smoke.mjs marscal:candidate marscal:previous
```

The test uses random loopback ports, a new Compose project, a disposable
Postgres volume and Mailpit. It checks repeat setup, metrics and domain
restrictions, admin login, a real booking, conflict rejection, guest mail,
restart, image replacement and a restore into an empty volume. Only its
own project is removed. Without a previous build it tests replacement with
the same image, not cross-version compatibility. It does not test public TLS,
an external identity provider or real SMTP delivery.

## Kubernetes

Use an external Postgres database with permissions for `citext`, `btree_gist`
and migrations. Create an existing Secret in the release namespace containing
`DATABASE_URL`, `MARSCAL_COOKIE_SECRET`, `MARSCAL_ENCRYPTION_KEY`,
`MARSCAL_METRICS_TOKEN`, `SMTP_HOST`, `SMTP_FROM`, relay credentials if needed
and OIDC issuer and client credentials if using SSO. Generate independent
random values with a secret manager, using 32 bytes encoded as base64 for the
encryption key. Set non-secret options in `config`, not in the Secret.

Example values for a private deployment behind a separately configured
trusted TLS proxy. Replace the version, origin, admin mailbox and domain.

```yaml
image:
  repository: ghcr.io/infrarhq/marscal
  tag: "0.1.3"
publicUrl: https://cal.example.org
existingSecret: marscal-runtime
config:
  MARSCAL_EMAIL_LOGIN: "true"
  MARSCAL_EMAIL_LOGIN_DOMAINS: example.org
  MARSCAL_ADMIN_EMAILS: owner@example.org
  MARSCAL_EMBED_ORIGINS: ""
```

```sh
helm lint deploy/helm/marscal -f values.local.yaml
helm template marscal deploy/helm/marscal -f values.local.yaml >/dev/null
helm upgrade --install marscal deploy/helm/marscal -f values.local.yaml --wait
```

Set `image.repository` explicitly, including on upgrade. Restrict pod network
access to trusted proxies and set up TLS before exposing the service. When
using an existing Secret, check its contents independently and restart web
and worker deployments after changes. For disposable tests only, omit
`existingSecret` and populate `secrets` in protected values. Helm stores
these values in release history. Never commit or log them.
