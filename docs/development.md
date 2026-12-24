# Development

You need Node.js 24, Corepack (it provides the pinned pnpm) and Docker with Compose v2.

```sh
corepack enable && pnpm install
cp .env.example .env      # then set MARSCAL_ENCRYPTION_KEY: openssl rand -base64 32
pnpm dev:infra            # local services, see below
pnpm dev:api              # API on :3000; migrates on start and runs the worker
pnpm dev:web              # web app on http://localhost:5180
pnpm dev:landing          # website on http://localhost:5190, optional
```

## Local services

| Service | Address | Use |
|---|---|---|
| PostgreSQL | `localhost:55432` | user, password and database `marscal` |
| Mock identity provider | `localhost:8089` | accepts any username |
| Mailpit | http://localhost:8025 | every email the app sends |
| Radicale (CalDAV) | `http://localhost:5232/<any-name>/` | any password |
| Baïkal (strict CalDAV) | `http://localhost:5233/dav.php/` | `marscal` / `pw` |

To sign in as an administrator, enter any username and these optional claims:

```json
{"email": "ada@example.com", "name": "Ada", "groups": ["marscal-admins", "sales"]}
```

## Checks

```sh
pnpm lint          # Biome, formatting included; pnpm format fixes it
pnpm typecheck
pnpm test          # unit and integration tests; they need pnpm dev:infra
pnpm build
pnpm docs:check    # links between documents, and settings missing from the reference
```

Integration tests create and drop their own databases on the local PostgreSQL. To check the
production image end to end, see [disposable verification](self-hosting.md#disposable-verification).

## Where things are

- An HTTP endpoint: schema in `packages/contracts/src`, route in `apps/api/src/modules`,
  client in `apps/web/src/api.ts`.
- A background task: `apps/api/src/jobs/handlers.ts`.
- An email: `apps/api/src/notifications`. `email-layout.ts` draws it, `booking-emails.ts` and
  `account-emails.ts` write it, `i18n.ts` holds the texts.
- A database change: a new numbered file in `apps/api/migrations`.
- An interface component: `apps/web/src/components/ui`.
- Interface texts: `apps/web/src/i18n/en`.

## Releases

Maintainers only:

1. Update `CHANGELOG.md`, the versions in every `package.json` and in the Helm chart.
2. Merge to `main` with green checks.
3. Tag that commit `vX.Y.Z` and push the tag.

The Release workflow checks that tag and versions agree, creates the GitHub release and, when
the repository is public, publishes `ghcr.io/infrarhq/marscal:X.Y.Z` for AMD64 and ARM64.
Tags never move. A mistake gets a new version.
