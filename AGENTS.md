# Instructions for coding agents

Marscal is an open source scheduling platform (Apache 2.0), a TypeScript monorepo. Read
[Architecture](docs/ARCHITECTURE.md) before changing behaviour and follow
[CONTRIBUTING](CONTRIBUTING.md), which holds the conventions for everybody.

## Structure

- `packages/core`: scheduling logic, no I/O.
- `packages/contracts`: HTTP schemas. Start here when a request or response changes.
- `apps/api`: Fastify, PostgreSQL, job worker, migrations.
- `apps/web`: React and Vite. Texts in English, in `src/i18n/en`.
- `apps/landing`: static website for marscal.io. English only.
- `deploy`: Docker Compose package and Helm chart for self-hosting.

## Rules

- Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm docs:check` before committing.
  Tests need `pnpm dev:infra`.
- Request bodies are validated strictly and unknown properties are rejected. Build them
  explicitly from the `@marscal/contracts` types.
- Side effects of booking changes go through the job outbox, never inline.
- Never edit a released migration. Test new tables on the shared service too.
- Raise `LEGAL_VERSION` in the contracts together with `apps/landing/src/legal.json`, and only
  when the maintainers have approved the new text.
- Colours come from the custom properties in `apps/web/src/styles.css` or the landing's
  equivalent, never hard-coded in components. Reuse `components/ui` and the `Wordmark`.
- Reuse the logo files in `apps/web/public/brand`. Do not redraw them. Commit only fonts whose licence allows it (see `docs/brand.md`).
- Write **Marscal** in prose. Keep identifiers, domains and variables lowercase or as they are.
- Plain, short sentences in sentence case, without dashes as punctuation.
- Never commit secrets, personal data or addresses of private systems. This repository is public.
