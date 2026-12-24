# Contributing to Marscal

Thank you for helping. Small, focused changes are the easiest to review.

## Before you start

- **Bugs:** open an issue with the steps, what you expected and the version.
- **Features:** open an issue first, so we can agree on the behaviour before you write code.
- **Vulnerabilities:** never use a public issue. Follow [SECURITY](SECURITY.md).

## Make a change

1. Fork the repository and create a branch from `main`.
2. Set up the project with the [development guide](docs/development.md).
3. Add or update tests. A bug fix comes with a test that fails without it.
4. Run the checks that CI runs:

   ```sh
   pnpm dev:infra
   pnpm lint
   pnpm typecheck
   pnpm test
   pnpm build
   pnpm docs:check
   ```

5. Open a pull request that says what changes for the user and how you checked it.
   Include screenshots for visual changes, on a wide and a narrow screen.

## Conventions

- **Contracts first.** Request bodies are validated strictly. Change the schema in
  `packages/contracts`, then the API and the web app.
- **Scheduling logic stays pure.** Slot calculation belongs in `packages/core`, without I/O.
- **Side effects go through the outbox.** Emails, calendar writes and webhooks are jobs
  committed with the booking change, never calls made inline.
- **Migrations only move forward.** Never edit one that has been released. New tables also
  need to work on the shared service, see [Architecture](docs/ARCHITECTURE.md#shared-service).
- **Interface.** Use the components in `apps/web/src/components/ui` and the colour variables,
  as the [design system](docs/design-system.md) describes. Every visible text lives in
  `apps/web/src/i18n/en`, in English.
- **Writing.** Plain, short sentences in sentence case. No dashes as punctuation.
- **Settings.** Document new environment variables in [Configuration](docs/configuration.md).
  A check fails if one is missing.

Commit messages say what the change does in one line, in the imperative.

## License

Contributions are accepted under the [Apache License 2.0](LICENSE), as its section 5 states.
Contribute only work you wrote or have the right to submit.

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
