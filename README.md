<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/brand/logo-reverse.svg" />
    <img src="apps/web/public/brand/logo.svg" alt="Marscal" width="280" />
  </picture>
</p>

<p align="center"><strong>Open source scheduling for teams, with single sign on included.</strong></p>

<p align="center">
  <a href="https://marscal.io">Website</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="docs/self-hosting.md">Self-hosting</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

Marscal gives people a page to book your time and keeps every calendar in step. It handles
personal events, round robin, collective meetings and routing forms. SSO, SCIM and every
team feature are part of the open source product: nothing is held back for a paid edition.

## Try it

You need Docker, Node.js 24 and Corepack.

```sh
git clone https://github.com/infrarhq/marscal.git && cd marscal
corepack enable && pnpm install
cp .env.example .env
sed -i.bak "s|^MARSCAL_ENCRYPTION_KEY=.*|MARSCAL_ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
pnpm dev:infra    # Postgres, a mock identity provider, two CalDAV servers and a mailbox
pnpm dev:api      # in one terminal
pnpm dev:web      # in another, then open http://localhost:5180
```

The mock provider accepts any username. [Development](docs/development.md) explains how to
sign in as an administrator, read outgoing email and try calendar sync.

To run Marscal for your organisation follow [self-hosting](docs/self-hosting.md), with
Docker Compose or Helm. If you prefer not to operate it, [Marscal Cloud](https://marscal.io)
is the same product hosted in the EU.

## What it does

- **Booking pages.** Several durations, buffers, notice, daily and weekly limits, questions,
  seats, recurring series and approval. Guests reschedule or cancel from a private link.
- **Teams.** Round robin by priority, weight and fairness, collective events, and mixed
  events with fixed and rotating hosts.
- **Calendars.** CalDAV (Infomaniak, Nextcloud, Fastmail, iCloud, Radicale), Google Calendar
  and Microsoft 365. Google Meet, Microsoft Teams or any service with a link per meeting.
- **Automation.** Reminders and follow-ups, signed webhooks, routing forms, a REST API with
  OpenAPI docs, and embeds.
- **AI apps.** Claude, ChatGPT, Codex and other MCP clients can read and change the bookings of
  the person who connects them.
- **Organisation.** OIDC sign in, SCIM 2.0, groups mapped to teams, passkeys, authenticator
  apps, sign in by email code, audit log and insights. There are no passwords.
- **No double bookings.** A PostgreSQL constraint guards every host, even when two guests
  book at the same moment.

The app and its emails are in English.

## How it is built

One container serves the web app, the API and the background worker. PostgreSQL is the only
other thing it needs.

| Path | Contents |
|---|---|
| [`packages/core`](packages/core) | Scheduling logic without I/O: intervals, slots, round robin |
| [`packages/contracts`](packages/contracts) | HTTP schemas shared by the API and the web app |
| [`apps/api`](apps/api) | Fastify API, worker, migrations |
| [`apps/web`](apps/web) | React app and public booking pages |
| [`apps/landing`](apps/landing) | The marscal.io website |
| [`deploy`](deploy) | Docker Compose package and Helm chart |

Read [Architecture](docs/ARCHITECTURE.md) for the data model and the reasons behind it.

## Contributing and support

Bug reports, ideas and pull requests are welcome: start with [CONTRIBUTING](CONTRIBUTING.md).
Report vulnerabilities privately, as described in [SECURITY](SECURITY.md).

Marscal is at an early stage. Minor versions before 1.0 can contain breaking changes, which
the [changelog](CHANGELOG.md) lists.

## License

[Apache License 2.0](LICENSE). The Marscal and Infrar names and logos are not covered by it:
see [NOTICE](NOTICE).

Marscal is made by [Infrar](https://infrar.io).
