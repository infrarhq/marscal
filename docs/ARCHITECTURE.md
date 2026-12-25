# Marscal architecture

Marscal is a scheduling platform for organisations that sign in through their own identity
provider. The same image runs in three ways, chosen with `MARSCAL_DEPLOYMENT`:

| Mode | Serves | Plans |
|---|---|---|
| `self_hosted` | One organisation | None, everything is available |
| `cloud` | One organisation on its own origin | Personal and Team |
| `shared` | Many organisations in one database, see [Shared service](#shared-service) | Personal and Team |

## Principles

1. **SSO first, never passwords.** Organisations sign in through OIDC; IdP
   groups (from the token or from SCIM) grant admin rights and team
   membership. Instances may also allow passwordless email sign in, with
   passkeys or an authenticator app as optional second factors.
2. **The database guarantees correctness.** Double booking is prevented by a
   Postgres exclusion constraint, not by application checks alone.
3. **Pure scheduling core.** Slot math lives in `@marscal/core` with no I/O, so
   time zones, DST, buffers, limits, seats and team logic are unit tested.
4. **Transactional outbox.** A booking change and the events it causes commit
   together; emails, calendar writes, webhooks and reminders run later as
   retryable jobs. Nothing is lost if a provider is down.
5. **One container.** The API serves the web app and runs the job worker.
   Self hosting needs Postgres and an OIDC client, SMTP for email sign in, or both.

## Layout

```
marscal/
├── packages/
│   ├── core/          Pure domain logic, no I/O
│   │   ├── interval.ts      Interval algebra
│   │   ├── schedule.ts      Weekly rules + date overrides → concrete windows (DST safe)
│   │   ├── slots.ts         Slot engine: fixed/pooled hosts, buffers, notice, window, limits, seats
│   │   └── round-robin.ts   Pooled host selection (priority, weight, fairness)
│   └── contracts/     TypeBox schemas: the HTTP contract shared by API and web
├── apps/
│   ├── api/           Fastify 5
│   │   ├── migrations/      Plain SQL, applied at boot under an advisory lock
│   │   └── src/
│   │       ├── auth/            OIDC (PKCE), email codes, second factors (TOTP, passkeys), sessions, API keys, provisioning, IdP group sync
│   │       ├── modules/         HTTP routes: users, teams, admin, schedules, out-of-office,
│   │       │                    event-types, bookings, calendars, automation (webhooks,
│   │       │                    workflows), routing-forms, insights, public, scim
│   │       ├── mcp/             Connected apps: OAuth server, MCP endpoint and its tools
│   │       ├── modules/bookings BookingService: availability, booking, seats, series, changes
│   │       ├── calendars/       CalDAV, Google, Microsoft clients; busy lookup; sync
│   │       ├── notifications/   Booking details, email templates, iCalendar, mailers, i18n
│   │       ├── automation/      Webhook delivery, workflow scheduling and runs
│   │       ├── jobs/            Job queue (SKIP LOCKED worker) and handlers
│   │       └── test/            Integration harness: real Postgres, stubbed IdP
│   └── web/           React 19 + Vite
│       ├── public/embed.js  Embed script (inline, popup, floating button)
│       └── src/
│           ├── pages/app/     Dashboard
│           ├── pages/public/  Profile, booker, manage booking, routing form (also under /embed)
│           ├── components/    Shell, UI primitives, icons, area components
│           └── i18n/          Interface texts, one file per area
├── deploy/helm/marscal  Helm chart
├── compose.yaml       Dev dependencies: Postgres, mock OIDC, Radicale, Mailpit
└── Dockerfile         Production image
```

## Domain model

| Table | Purpose |
|---|---|
| `users` | One row per person. OIDC identity (`issuer` + `subject`), or pending until first sign in when created by SCIM. Locale, time format, destination calendar. |
| `authentication_settings`, `sso_configurations`, `sso_recovery_codes` | Organisation SSO, encrypted immutable drafts, tested activation and short-lived email proof. |
| `sessions`, `api_keys` | Opaque tokens stored as sha256 hashes. Sessions keep the ID token for RP-initiated logout. |
| `oauth_grants`, `oauth_tokens` | Connected apps: what one person allowed one app, and its codes and tokens as sha256 hashes. |
| `teams`, `team_members` | Owner, admin and member roles. A membership's `source` is `manual` or `idp`. |
| `group_mappings` | IdP group → team + role. `idp` memberships mirror these exactly. |
| `scim_groups`, `scim_group_members` | Groups pushed over SCIM; they feed `users.idp_groups`. |
| `schedules`, `out_of_office` | Weekly rules and date overrides per time zone; absences with an optional redirect colleague. |
| `calendar_connections`, `calendars` | Connected accounts (credentials sealed with AES-256-GCM) and their calendars, with conflict checking per calendar. |
| `event_types`, `event_type_hosts` | Personal or team events with every option; team hosts are `fixed` or `pooled`. |
| `bookings` | Time, status, resolved location, iCalendar UID and sequence, seats, recurring series id. |
| `booking_attendees` | One row per guest (several for seated events), with answers and a hashed manage token. Rows with `added_by` are people added later by a host or the guest; they hold no seat. |
| `booking_hosts` | One row per host with a `tstzrange`; `EXCLUDE USING gist (user_id WITH =, period WITH &&) WHERE (active)`. |
| `booking_references` | Events written into external calendars, for later deletion. |
| `workflows`, `workflow_event_types` | Email automations and the events they apply to. |
| `webhooks`, `webhook_deliveries` | Subscriptions (secret sealed) and the delivery log. |
| `routing_forms`, `routing_form_responses` | Forms, routing rules and submissions. |
| `jobs` | The outbox: kind, payload, run time, attempts, lease, group key for cancellable reminders. |
| `audit_log`, `instance_settings` | Security-relevant changes; organisation name, booking footer. |
| `organisation_profile` | Optional public booking namespace and revision. Public display name stays in general settings. |
| `cloud_settings` | Trial, Personal host, interval and current sandbox order, customer, subscription, seats and expiry. |
| `stripe_events` | Processed sandbox event IDs and receipt times for duplicate delivery handling. |
| `images` | Profile photos and the company logo, as PNG, JPEG or WebP up to 512 KB. See [Pictures](#pictures). |
| `company_profile` | Private invoicing details, optional drafts and a revision for concurrent administrator edits. Separate from public organisation branding. |

## Scheduling model

Every event resolves to a list of hosts, each `fixed` or `pooled`:

| Event | Hosts |
|---|---|
| Personal | The owner, fixed |
| Collective | Every host fixed: all must be free |
| Round robin | Every host pooled: one free host is assigned |
| Mixed | Fixed hosts plus a pool |

A slot is offered when every fixed host is free and, if there is a pool, at
least one pooled host is free. "Free" means inside the host's schedule window
and, padded by the event's buffers, clear of busy time: active bookings, out of
office periods and events from connected calendars (`BusyProvider`). Then the
event's daily and weekly caps apply, and seated bookings with room left are
offered as joinable slots.

Disabled fixed participants make an event unavailable instead of being silently
dropped. Native video events also require matching writable destination calendars.
In cloud mode, new bookings additionally enforce selected hosts and the effective
plan at booking time. Trial expiry does not cancel existing bookings.

At booking time each start (one, or every occurrence of a recurring series) is
re-validated inside one transaction, a pooled host is picked (highest priority,
then lowest bookings to weight ratio over 30 days, then longest wait; a series
keeps the same host), and host rows are inserted. If another guest won the race
the exclusion constraint rejects the insert and the guest gets 409. Joining a
seat locks the booking row and counts attendees under the lock.

An attendee's `recurrence_id` identifies their reservation independently of shared
sessions. This lets recurring group reservations overlap without exposing or
cancelling another guest's series. Series changes use an advisory transaction
lock per reservation. A whole-series move releases affected seats, revalidates
every replacement and commits all changes together, preserving local calendar
cadence. Group approval applies to the whole session; guests joining an already
approved session are accepted automatically.

Hosts, team managers and administrators can add people to an open booking, and
so can the guest who booked when the event type allows it
(`guests_can_add_attendees`, never on seated events). At most 10 people are
added per booking; on request the change also applies to the later occurrences
of a series. Added people are marked with `added_by`, are excluded from every
seat count, and get their own manage link that can only view the booking and
leave it: cancelling and rescheduling with it are refused. When the guest
reschedules, the added people move to the replacement booking. Each change bumps
the iCalendar sequence and emits `attendee_added` or `attendee_removed` through
the outbox (emails, calendar sync, `booking.attendee_*` webhooks).

Google Meet and Microsoft Teams conferences are created from the booking outbox
before confirmation emails are composed. The organiser's native calendar event
is retained as an `is_conference` booking reference so ordinary mirror refreshes
do not recreate rooms. Pending provider generation persists its reference and
retries. After four attempts, about seven minutes, the emails go out without the
link and tell the host; `booking.late_link` keeps trying and sends the link to
everybody when it exists. Google uses a deterministic event/request ID; Microsoft uses a stable
transaction ID. Cancellation removes the native calendar event.

An organiser can request a replacement link for one upcoming, accepted online
booking with `POST /api/bookings/:uid/meeting-link`. The request names the
iCalendar sequence the organiser saw. A booking lock serialises requests.
`booking.change_link` keeps the previous link available and uses a separate
provider key and pending calendar reference for each replacement. On success
the worker promotes the new room, increments the existing invite's sequence,
and queues calendar sync and individual update emails in one transaction.
The old room becomes an ordinary reference for sync to remove. A failed
replacement leaves the booking unchanged and the organiser can try again.
No reschedule or cancellation workflow runs for a link change.

Destination calendars are reconciled, not only written on booking events.
`CalendarService.reconcileDestinations` queues a `calendar.sync` upsert for every
accepted, upcoming booking that has no reference in an active host's writable
destination calendar on a connection that syncs. It runs when a destination is
chosen, a connection is added, refreshed or removed, and every five minutes on
worker replicas. Bookings with a sync queued, or whose sync failed in the last
six hours, wait for their own retries. Because an upsert first deletes the
booking's references, a changed destination moves the event out of the former
one.

In the same turn `CalendarService.checkConnections` reads the calendar list of every
account that nobody checked for an hour. New calendars are added; a calendar the account no
longer lists is marked, skipped in busy lookups and forgotten after 30 days unless it is
the destination. When an account in use keeps failing, its owner gets one email through
the outbox: after two refused sign ins in a row, or after a day of any other error.

Calendar review reads events only on request, ten calendars at a time, and passes them to
the browser without storing them. The rules are pure functions in
`packages/core/src/calendar-review.ts`, which the page runs, so the server never holds
everything a person has planned. API keys and connected apps cannot use this reading.

## Identity

- Authorization code flow with PKCE, state and nonce via `openid-client`.
  Pending login state rides in a signed, httpOnly cookie for 10 minutes.
- Users are matched by `issuer` + `subject`. A SCIM-provisioned user (no subject
  yet) is linked on first sign in by email. A new identity whose email belongs
  to another linked user is refused.
- Administrator groups follow the active organisation SSO configuration, falling
  back to `OIDC_ADMIN_GROUPS` for operator bootstrap. Empty organisation groups
  retain admin roles managed in Marscal. Bootstrap without admin groups still
  makes the first user an admin.
- Disabling a user (admin UI or SCIM `active: false`) deletes their sessions.
- Removing a member is a separate administrator action, available on cloud and
  self-hosted instances. `users.removed_at` retains an inactive identity record
  so bookings keep their host and SSO cannot recreate access. Removed users are
  absent from member directories and cannot be re-enabled by SCIM or the disable
  switch. Sessions, API keys, connected apps, MFA credentials/challenges, teams, cloud hosting and
  outstanding invitations are revoked atomically. Personal events are hidden and
  automations disabled. Existing bookings and their calendar references remain;
  admins can find and manage bookings belonging to removed hosts. Teams that
  lose their last active owner pass to the administrator performing the removal.
  Self-removal is refused and concurrent administrative changes recheck the actor
  under locks. Database guards reject new credentials or group memberships for a
  removed identity. Rejoining requires a fresh admin invitation and verified sign
  in with the original authentication method/SSO identity; it does not restore
  old credentials, manual team roles or published pages.
  SSO group mappings still follow the newly verified identity provider claims.
- Cookies are httpOnly and SameSite=Lax; only JSON bodies are parsed, so cross
  site forms cannot drive writes. API keys (`Authorization: Bearer mcal_...`)
  act as their owner but cannot create further keys.
- Email sign in (`MARSCAL_EMAIL_LOGIN=true`): a 6 digit code, valid 10
  minutes, five guesses, at most three emails per address every 15 minutes.
  Only an HMAC of the code under the encryption key is stored. The start
  endpoint answers the same for every address; SSO accounts get a notice
  instead of a code, so email sign in never bypasses the identity provider.
  The first successful code creates the account (`auth_kind = 'email'`). Email
  and SSO accounts never merge automatically. Users can explicitly link their
  company identity after verifying their own email in a signed-in session.
  Linked email accounts retain email recovery; SSO-only accounts enable it only
  after an authenticated recovery-code verification. Email second factors still
  protect email sign-in; company SSO authentication is delegated to the provider.
- Second factors are for email accounts only: passkeys (WebAuthn via
  `@simplewebauthn/server`, relying party = the public URL's host) and TOTP
  (RFC 6238, secret sealed, last step stored against replay). The first factor
  comes with ten recovery codes, stored as HMACs and usable once. After a
  correct email code, an account with a factor gets a 10 minute second step
  (`mfa_challenges`, five tries) instead of a session.
- Admins can set `requireTwoFactor`: email accounts without a factor then reach
  only `/api/me` and the security endpoints until they add one, and cannot
  remove their last factor. An email account admin must have a factor before
  turning it on.
- Guests never need an account. Each attendee's manage token is an HMAC of
  their id under the encryption key, so emails can carry it while the database
  keeps only its sha256.

Organisation invitations are explicit admission to this instance, including external
email domains, and do not enable hosting. An admin with Team access (or any
self-hosted admin) creates a seven-day invitation and a transactional email job.
The invitee must prove the invited email through a login code or verified OIDC
email. Acceptance locks the invitation, rechecks effective Team access and the
waitlist, and adds optional team membership with the member role. Revocation or
expiry invalidates even previously issued login codes for new accounts. Accepted
members retain sign-in access after plan expiry. Disabled accounts cannot be
reinvited or revived by an invitation. Operator email-login domain restrictions
still apply. Onboarding dismissal is a per-user preference and changes no access
or billing settings.

Organisation SSO is stored separately from general instance settings. Drafts seal
all provider settings, including the secret, under AES-256-GCM. The active
configuration changes only after a signed, session-bound OIDC test has proved the
administrator's identity and configured admin-group membership. Cloud activation
and disabling require recent mailbox proof, bound to both the session and the
current email. Immutable configuration IDs and a revision reject stale login
callbacks and draft activations. PKCE, state, nonce, issuer, audience and signature
validation remain in `openid-client`. New providers use pinned public HTTPS
requests with private/reserved IP rejection, response bounds and no redirects.

Email accounts can hold an explicitly linked issuer/subject without losing email
sign-in. Providers that omit `email_verified` require explicit mailbox verification
before binding a new identity. Verified users of an explicitly selected new issuer
can migrate existing SSO identities by the same email; same-issuer subject changes
still require explicit linking. New organisation-provider identities are retained
as admitted members and, on cloud, take a member seat. Waitlist admission, disabled users
and removal tombstones remain enforced. Trial expiry prevents configuration
changes but never disables an existing sign-in provider. Explicit disabling is
persisted and does not fall back to the environment provider after restart.
Session logout only sends an ID token back to its issuing provider.

## Side effects

`BookingService` calls `Notifier.notify(tx, event)` inside the transaction; the
outbox notifier writes a `booking.event` job. The worker fans that out, in one
transaction, into independent jobs:

| Job | Does |
|---|---|
| `booking.change_link` | Prepares a replacement and commits the link and its follow-up jobs |
| `booking.link_email` | Sends a link update if the meeting, link and recipient are still current |
| `calendar.discard_room` | Removes a staged room after a failed or expired replacement |
| `email.send` | One email (attendee or host), with an iCalendar REQUEST or CANCEL |
| `calendar.sync` | Writes the booking into each host's destination calendar, or deletes it |
| `webhook.deliver` | One signed POST; logged; retried with backoff |
| `workflow.run` | One workflow's emails, now or at its due time (group key lets cancels drop it). Saving a workflow with `applyToExisting` plans it for bookings already made, in place of its earlier jobs |

Workers claim due jobs with `FOR UPDATE SKIP LOCKED` and a five minute lease,
so any number of replicas can run them and crashed work is retried.

## Public addresses and navigation

`public_path(text)` resolves the organisation namespace from its singleton row.
Event lists, profiles, routing targets, out-of-office referrals, guest management
and booking notification loaders use it. Email jobs resolve current addresses
when running; booking IDs, calendar UIDs and manage tokens never change.
The shared `parsePublicPath` is used by both the web router and production SPA
fallback. It disambiguates personal event paths and company profile paths, handles
embeds and base64url booking IDs, and returns 404 for old or mismatched namespaces.
Public REST API endpoints keep their existing paths within the isolated instance.

Company address setup is optional, administrator-only and revision protected.
It does not require Team, change when a plan changes, or expire with a trial.
Invoice data remains separate and private. No redirect aliases are retained.
Dedicated cloud deployments use one organisation per origin. On the shared service
setting an address needs Team, and it stays while teams, forms or company sign in use it.

The app groups organisation settings under Organization: profile, Members,
Billing (cloud), Authentication and Advanced. Members owns the directory,
invitations and cloud hosting selection. Billing owns the plan summary and
billing interval. Personal Settings remains separate. SSO status is read from
the actual active configuration, independently of whether the plan allows edits.

## Pictures

Photos and the company logo live in the database, so a backup holds them and the service needs no
file storage. The browser crops and re-encodes a picture before it sends it, which also drops the
place and device a camera writes into the file. The request body is the picture itself. The server
trusts neither the browser nor the declared type: `lib/images.ts` reads the type and the size from
the bytes and refuses anything that is not a small PNG, JPEG or WebP. SVG becomes PNG in the browser
and is never stored.

A new picture gets a new ID and the old row is deleted, so `GET /api/public/images/:id` can be
cached forever. Pictures are public, like the booking pages they are on. Members set their own
photo. Only administrators set the logo, which is recorded in the audit log.

`notifications/brand.ts` puts the logo in emails about bookings and in those of workflows. Emails
about accounts, such as sign in codes and invitations, always show the Marscal logo, so nobody can
write to a stranger with another company's. An email links to the logo. After a change, earlier
emails show the organisation's name in its place.

## Plans and payments

These exist only in the `cloud` and `shared` modes. `cloud_settings` stores the plan, trial
dates, the retained Personal host, billing preference and a revision. Team is priced per
active member: every enabled, admitted member is bookable and is one seat.
`MARSCAL_CLOUD_HOST_LIMIT` caps members plus pending invitations. `cloud_hosts` and
`cloud_quotes` are inert since migration 0012.

Stripe is optional. With `MARSCAL_STRIPE_MODE` set to `sandbox` or `live`, the API registers
the routes in `apps/api/src/billing` after checking that account, catalogue, tax settings and
customer portal belong to that mode. Administrators can start or resume one order, discard an
open session and open the customer portal. The server fixes the price, redirects and customer.

The webhook handler verifies the signature on the raw request bytes. It serialises Stripe
reads separately from booking locks, checks the current subscription and paid invoice, and
commits the event ID with the new state. Booking, membership and workflow checks use the
local allowance and expiry. A checkout redirect is only a cue to refresh Billing.

## Connected apps

`/mcp` is a stateless MCP endpoint over HTTP. It has no session store, so any replica can answer.
`mcp/tools.ts` lists the tools and `mcp/setup-tools.ts` holds those for event types, working hours,
time away and workflows. They call the same functions as the REST routes, with the same checks for
the person. Booking changes go through `BookingService`, so emails and calendar writes stay in the
outbox. A tool changes only the settings it names: the update functions lock the row and give the
current values to their caller, so two calls at the same time do not undo each other.

Marscal is the OAuth 2.1 authorization server for this endpoint alone:

- An app identifies itself with the https address of a metadata document. There is no
  registration and no client secret. The document is read with the same guards as webhooks: public
  addresses only, no redirects, a size and a time limit.
- The consent page shows the host of that address, because the app chooses its own name. The
  return address must be in the document. Only the port of a loopback address may differ.
- PKCE with S256 is required. A code lives two minutes and works once.
- An access token lives an hour. A refresh token lives 30 days and is replaced at each use. When a
  code or an old refresh token comes back, the whole connection ends. A used refresh token still
  works for a minute, for answers that got lost.
- These tokens work at `/mcp` and nowhere else. Sessions and API keys do not work there.
- Consent needs a browser session. An API key cannot connect an app.
- There are three scopes. `marscal:read` is always part of a connection. `marscal:write` changes
  bookings. `marscal:manage` sees and changes the setup, and its switch starts off. A tool that needs
  a missing scope answers `insufficient_scope`, so the app can offer to connect again.
- The scopes belong to the connection and are read at every call. A person changes them in Settings
  (`PATCH /api/connected-apps/:id`), which needs a browser session as well, and the tokens that the
  app already has follow at once.
- An app on the person's own computer takes its answer in a second tab. The consent page waits until
  the code has been used, closes that tab and says that the app is connected. If the browser blocks
  the tab, the page itself goes to the app as usual.

Guests write part of what the tools return. Lists leave their notes out. The detail puts them, and
the reason a guest gave for cancelling, under `writtenByGuests`, and the instructions tell the app
not to follow them. That lowers the risk of injected instructions but cannot remove it. The limits
are the ones above: the rights of the person, the scopes they allowed, 60 changes in an hour and the
audit log. Two settings that could send guest data or guests themselves elsewhere are not offered to
apps: workflows to a fixed address and the page after a booking. An app can still write a meeting
link or the text of an email, so the instructions tell it to show each change and wait for a yes.

## Shared service

With `MARSCAL_DEPLOYMENT=shared` one deployment serves many organisations. A workspace is
one organisation with one or more members. Its plan is its own row in `cloud_settings`, so
Personal, trial and Team are states of the same workspace. Personal holds one member.

`node dist/db/migrate-cli.js --init-shared <role>`, run as the schema owner, applies base
migrations and workspace policies in a single transaction on an empty PostgreSQL 17 database.
The service itself connects as that unprivileged role. The server checks its restricted role and row
security on startup. Every application table has a workspace column and a policy for reads
and writes. Foreign keys include the workspace because PostgreSQL integrity checks bypass
row policies. Unique constraints keep their base names and gain the workspace, so
`ON CONFLICT ON CONSTRAINT` works in every mode.

**Selecting the workspace.** `shared-routing.ts` is the only place that does. PostgreSQL
functions with fixed search paths return only the workspace ID, never tenant data, and the
server never accepts that ID from a client.

| Request | Selected by |
|---|---|
| App and account | Session token hash |
| API key, SCIM, connected app | Token hash |
| Email sign in | The address's proven account, else a new workspace, or an invitation ID |
| Company sign in | Company address, then the signed sign in cookie |
| Public person, booking, slot, picture | Username, booking UID, event ID, picture ID |
| Public team, routing form | Company address in the `organisation` query parameter |
| Stripe webhook | Stored checkout, subscription or customer ID, after the signature check |

A visitor's own session never selects the owner of a public page. AsyncLocalStorage
propagates the selection to queries, which set the workspace only for the lifetime of the
transaction. A missing request context is an error.

**Email addresses.** Only an account that proved its mailbox reserves its address across
the service. Accounts asserted by an organisation's identity provider or SCIM client exist
in that workspace alone. If either changes a member's address, the account loses email sign
in. An invitation joins its workspace only when the person opens its link. An address with
an account elsewhere cannot accept it. A removed member may open a new workspace.

**Upgrades.** `marscal_shared.secure()` protects every table that has no workspace yet. The
migration command calls it after new base migrations, then applies those in
`migrations/shared`. A base migration needs no knowledge of workspaces unless it adds a
unique constraint that must be per workspace, which goes in a shared migration.

**Public names.** `marscal_shared.public_names` gives each username and company address
one holder. Triggers maintain it and its primary key settles concurrent claims.

**Billing.** Webhooks deduplicate events and update the plan in one transaction in the
selected workspace. The Stripe lock is per workspace. Event metadata never selects one.

A single worker finds workspaces with due jobs through a narrow database function.
It claims each batch and executes handlers in the corresponding scope. Reconciliation
selects only workspaces with potentially missing calendar events, and the calendar check
only those with an account that is due. Expiry runs once
across the pool. Ordinary handler queries have no cross-workspace maintenance role.

## Security notes

- Company profile reads require an administrator; writes additionally require a
  browser session. Conditional revision updates prevent lost edits. The audit log
  records changes without copying invoicing details. Public booking responses
  never include company tax identifiers, billing addresses or contacts. Saving a
  company profile does not start payments, enable a plan or send invoices.

- Credentials at rest (calendar passwords, OAuth tokens, webhook secrets) are
  sealed with AES-256-GCM under `MARSCAL_ENCRYPTION_KEY`.
- Webhook targets on private networks are refused by default (SSRF).
- Content Security Policy: same-origin scripts; booking pages under `/embed/`
  allow framing by `MARSCAL_EMBED_ORIGINS`, everything else denies framing.
- Public endpoints are rate limited per IP. Public responses never include host
  emails or other guests' details unless the host enabled showing attendees.
