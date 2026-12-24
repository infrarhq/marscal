# Configuration

Marscal reads environment variables at startup and refuses to start with an invalid
combination. [`.env.example`](../.env.example) has the values for local development.

## Required

| Variable | Meaning |
|---|---|
| `MARSCAL_PUBLIC_URL` | Address people open, without a path, such as `https://cal.example.org` |
| `DATABASE_URL` | PostgreSQL 14 or newer, with the `citext` and `btree_gist` extensions |
| `MARSCAL_COOKIE_SECRET` | At least 32 characters. Signs short-lived sign in cookies |
| `MARSCAL_ENCRYPTION_KEY` | 32 bytes in base64: `openssl rand -base64 32`. Seals credentials and derives guest links. Changing it makes both unusable |

You also need one way to sign in: `OIDC_ISSUER`, `MARSCAL_EMAIL_LOGIN=true`, or both.

## Sign in

| Variable | Default | Meaning |
|---|---|---|
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | | OpenID Connect provider. Settings activated in the app take precedence |
| `OIDC_PROVIDER_NAME` | `SSO` | Label of the sign in button |
| `OIDC_SCOPES` | `openid email profile` | |
| `OIDC_GROUPS_CLAIM` | `groups` | Claim that lists the groups |
| `OIDC_ADMIN_GROUPS` | | Groups whose members administer the installation. Empty: the first person to sign in does |
| `OIDC_TRUST_EMAIL` | `false` | Treats addresses as verified when the provider sends no `email_verified` claim, as Microsoft Entra ID does. Set it only if people cannot choose their own address there |
| `OIDC_ALLOW_INSECURE` | `false` | Allows a provider without HTTPS. Local development only |
| `MARSCAL_EMAIL_LOGIN` | `false` | One-time codes by email. Needs SMTP |
| `MARSCAL_EMAIL_LOGIN_DOMAINS` | | Domains allowed to use email sign in. Empty: any |
| `MARSCAL_ADMIN_EMAILS` | | Email accounts that become administrators |
| `MARSCAL_SCIM_TOKEN` | | Enables SCIM at `/scim/v2` with this token |
| `MARSCAL_SESSION_TTL_HOURS` | `336` | How long a session lasts |
| `MARSCAL_WAITLIST_ONLY` | `false` | `true` closes registration. Existing accounts and invitations keep working |

## Email

| Variable | Default | Meaning |
|---|---|---|
| `SMTP_HOST` | | Empty: no email is sent |
| `SMTP_PORT` | `587` | |
| `SMTP_SECURE` | `false` | `true` for implicit TLS, usually port 465 |
| `SMTP_USER`, `SMTP_PASSWORD` | | |
| `SMTP_FROM` | `Marscal <no-reply@host>` | Sender |

## Calendars and meetings

| Variable | Default | Meaning |
|---|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | | Google OAuth app |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | | Microsoft OAuth app |
| `MICROSOFT_TENANT` | `common` | |
| `MARSCAL_VIDEO_URL_TEMPLATE` | `https://meet.jit.si/marscal-{uuid}` | Link for each meeting. Must contain `{uuid}` |

## Behaviour

| Variable | Default | Meaning |
|---|---|---|
| `MARSCAL_INSTANCE_NAME` | `Marscal` | Name shown in the app and emails |
| `MARSCAL_DEFAULT_TIMEZONE` | `UTC` | |
| `MARSCAL_EMBED_ORIGINS` | `*` | Sites that may embed booking pages, separated by commas |
| `MARSCAL_CORS_ORIGINS` | | Sites that may call the public API from a browser |
| `MARSCAL_CALENDAR_REVIEW` | | Who can compare their connected calendars in **Calendar review**: email addresses separated by commas, or `*` for everybody |
| `MARSCAL_CALDAV_ALLOW_PRIVATE` | `true` | `false` refuses calendar servers on private networks. Always refused when offering Marscal as a service |
| `MARSCAL_WEBHOOKS_ALLOW_PRIVATE` | `false` | Allows webhooks to private networks |
| `MARSCAL_METRICS_TOKEN` | | Bearer token for `/metrics`. Empty: open |
| `MARSCAL_SOURCE_URL` | | Link to the source code, shown in the app |

## Process

| Variable | Default | Meaning |
|---|---|---|
| `HOST`, `PORT` | `0.0.0.0`, `3000` | |
| `MARSCAL_TRUSTED_PROXIES` | `1` | How many proxies are in front, or their addresses and ranges. The client address used by rate limits and the audit log comes from the last one; `0` ignores forwarded headers |
| `MARSCAL_WORKER` | `true` | `false` for replicas that only serve requests |
| `MARSCAL_AUTO_MIGRATE` | `true` | Applies migrations at startup |
| `MARSCAL_WEB_DIST`, `MARSCAL_MIGRATIONS_DIR` | set in the image | Built web app and migrations |

## Feedback widget

The feedback button appears only if a key is set, and sends reports to Infrar. Without a key
there is no button and nothing leaves the installation.

| Variable | Meaning |
|---|---|
| `INFRAR_FEEDBACK_SECRET_KEY` | Key of the Infrar namespace that receives reports |
| `LANDING_FEEDBACK` | `true` when building the website adds the button there too; off by default |
| `INFRAR_FEEDBACK_API_URL` | Infrar address |
| `INFRAR_FEEDBACK_SERVICE_NAME`, `INFRAR_FEEDBACK_LOG_SERVICES` | Name of this service and others whose logs a report may include |
| `INFRAR_FEEDBACK_LOG_MAX_LINES`, `INFRAR_FEEDBACK_LOG_MAX_BYTES`, `INFRAR_FEEDBACK_LOG_RETENTION_SECONDS` | Limits on those logs |

## Offering Marscal as a service

A normal installation does not need these. `MARSCAL_DEPLOYMENT` is `self_hosted` by default
and has no plan limits. `cloud` runs one organisation with the Personal and Team plans.
`shared` runs many organisations in one database, see
[Architecture](ARCHITECTURE.md#shared-service).

| Variable | Meaning |
|---|---|
| `MARSCAL_DEPLOYMENT` | `self_hosted`, `cloud` or `shared` |
| `MARSCAL_CLOUD_ALLOWED_EMAILS`, `MARSCAL_CLOUD_ALLOWED_DOMAINS` | Who may enter a `cloud` instance |
| `MARSCAL_CLOUD_HOST_LIMIT` | Members of an organisation at most, up to 1000 |
| `MARSCAL_CLOUD_TEAM_ACCESS_UNTIL` | Grants Team on a `cloud` instance until this date |
| `MARSCAL_STRIPE_MODE` | `sandbox` or `live`. Empty: no payments |
| `MARSCAL_STRIPE_SANDBOX_ID`, `MARSCAL_STRIPE_TEST_KEY` | Account and key for `sandbox` |
| `MARSCAL_STRIPE_ACCOUNT_ID`, `MARSCAL_STRIPE_LIVE_KEY` | Account and key for `live` |
| `MARSCAL_STRIPE_WEBHOOK_SECRET`, `MARSCAL_STRIPE_PORTAL_CONFIGURATION` | Webhook signature and customer portal |
