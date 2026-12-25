# Changelog

Notable changes to Marscal. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and versions follow [Semantic Versioning](https://semver.org/). Before 1.0 a minor version can
contain breaking changes.

## [Unreleased]

## [0.4.2] - 2026-12-25

### Fixed

- The data processing agreement of the managed service describes how it separates the data of
  organisations: with row-level security in one database, not with a database for each. It applies to
  new workspaces.

## [0.4.1] - 2026-12-25

### Changed

- The data processing agreement of the managed service names optional profile photos among the
  personal data. It applies to new workspaces.

## [0.4.0] - 2026-12-25

### Added

- Profile photos. Members upload, crop and remove theirs in Settings. Guests and colleagues see it
  next to their name.
- Company logo. Administrators set it in Organisation, Company profile. Guests see it above booking
  pages, confirmations and routing forms, but not in embeds. Emails about bookings and workflows
  carry it too. Sign in codes, invitations and other emails about accounts keep the Marscal logo.

### Changed

- A new workflow before the start or after the end asks which bookings it is for: only new ones, or
  also those already made. When you edit one, the box appears only if the change moves emails or adds
  bookings.
- The privacy notice of the managed service describes photos and logos.
- The booking page card in the sidebar has a "Copy link" button in place of the cut address.

## [0.3.2] - 2026-12-25

### Changed

- New logo: the Mars disk with its fault and two craters is back, with an uppercase wordmark drawn
  for Marscal and a clearer symbol at small sizes.

## [0.3.1] - 2026-12-24

### Added

- Connected apps: change what an app may do in Settings, without connecting it again.
- Workflows before the start or after the end can also apply to bookings already made, with a box in
  the editor, `applyToExisting` in the API and the same setting for connected apps.
- Connected apps show the logos of Claude, Claude Code, ChatGPT and Codex, chosen by the verified
  address of the app.

### Fixed

- Menus of rows open over the page. A card no longer cuts them off or scrolls when they open.

## [0.3.0] - 2026-12-24

### Added

- Connected apps can change the setup, when the person allows it: event types, working hours, special
  dates, time away and workflows such as a reminder the day before. This is a permission of its own
  and starts off. Connect an app again to add it to a connection that already exists.
- Connected apps can filter bookings by date and event type and read long lists page by page.

### Changed

- Connected apps: free times that do not fit in one answer stop after a whole day and say where to
  continue.
- The privacy notice of the managed service describes the new permission of connected apps.
- The container image is built once for both processors, without emulation.

## [0.2.1] - 2026-12-24

### Changed

- Connected apps: after you allow an app on your own computer, such as Codex or Claude Code, Marscal
  says when it is connected and what to do next. The bare page of the app closes by itself. The list
  of connected apps is up to date when you come back to it.

### Fixed

- Calendar review: holiday and birthday calendars on CalDAV servers are recognised by their name, and
  a calendar whose events are all marked as free says so instead of looking like it blocks bookings.

## [0.2.0] - 2026-12-24

### Added

- Connected apps: use Marscal from Claude, ChatGPT, Codex, Claude Code and other apps that support
  the Model Context Protocol, at `/mcp`. People choose what an app may do and disconnect it in
  Settings. Administrators can turn connected apps off for the organisation. On a shared service they
  start off for organisations that already exist.
- Calendars: Marscal checks connected accounts every hour, finds new and removed calendars by itself
  and writes to their owner when an account stops working.
- Calendar review: a page that compares all connected calendars and points out busy times that do not
  block bookings, one calendar connected twice, calendars of other people or holidays that block
  bookings, calendars without events for a year and copies of an event with different times. Search,
  filters and bulk changes for people with many calendars. Off by default, see
  `MARSCAL_CALENDAR_REVIEW`.

### Changed

- `mcp` and `oauth` are reserved names for booking pages. Rename a person or team that uses one of
  them before you upgrade.
- The terms and the privacy notice of marscal.io describe connected apps and Calendar review.
- Calendars: reconnecting an account keeps its calendars and settings instead of adding it again.
- Calendars: a calendar that appears after connecting blocks bookings only when it is the person's
  own. Calendars that others share wait for a choice.

### Fixed

- When Google Meet or Microsoft Teams takes too long to create a link, guests now get their
  confirmation without it instead of none. The host is told, can add another link, and Marscal sends
  the missing one as soon as it exists.
- Calendars: Google accounts with more than 100 calendars were read in part, and more than 50 checked
  calendars were not checked at all. Long lists from Microsoft are read to the end too.
- Calendars: when Google or Microsoft is not available, the page says why and what to do instead of
  naming an administrator setting that does not exist.
- Calendars: connecting Google or Microsoft always asks which account to use, so a second account can
  be added.

## [0.1.4] - 2026-12-24

### Changed

- The privacy notice and cookie policy of marscal.io describe how website visits are counted: daily
  totals, without cookies or scripts.

## [0.1.3] - 2026-12-24

### Changed

- New logo: the Mars disk split by its fault, with a lowercase wordmark drawn from Space Grotesk,
  an open source font.

## [0.1.2] - 2026-12-24

### Changed

- The website shows the feedback button only when built with `LANDING_FEEDBACK=true`.

## [0.1.1] - 2026-12-24

### Added

- Self-hosted installations can set `MARSCAL_VIDEO_URL_TEMPLATE` in `.env` to use their own video service.

### Changed

- The self-hosting guide starts from the published image. Building from source stays possible.
- The feedback button appears only when the server has a key to forward reports.
- Dependencies are up to date, including React Router 8 and @fastify/static 11.

### Fixed

- Pages answer `HEAD` requests, so uptime monitors and link checkers work.
- An empty `MARSCAL_VIDEO_URL_TEMPLATE` no longer stops the server from starting.

## [0.1.0] - 2026-12-24

First open source release.

- Booking pages, personal, collective and round robin events, group sessions and recurring series.
- CalDAV, Google Calendar and Microsoft 365, with native Google Meet and Microsoft Teams links.
- Workflows, signed webhooks, routing forms, embeds and a REST API.
- OIDC, SCIM, sign in by email code, passkeys and authenticator apps.
- Dedicated deployments for one organisation, and a shared service for many with row level security.
- Docker Compose package and Helm chart.

[0.4.2]: https://github.com/infrarhq/marscal/releases/tag/v0.4.2
[0.4.1]: https://github.com/infrarhq/marscal/releases/tag/v0.4.1
[0.4.0]: https://github.com/infrarhq/marscal/releases/tag/v0.4.0
[0.3.2]: https://github.com/infrarhq/marscal/releases/tag/v0.3.2
[0.3.1]: https://github.com/infrarhq/marscal/releases/tag/v0.3.1
[0.3.0]: https://github.com/infrarhq/marscal/releases/tag/v0.3.0
[0.2.1]: https://github.com/infrarhq/marscal/releases/tag/v0.2.1
[0.2.0]: https://github.com/infrarhq/marscal/releases/tag/v0.2.0
[0.1.4]: https://github.com/infrarhq/marscal/releases/tag/v0.1.4
[0.1.3]: https://github.com/infrarhq/marscal/releases/tag/v0.1.3
[0.1.2]: https://github.com/infrarhq/marscal/releases/tag/v0.1.2
[0.1.1]: https://github.com/infrarhq/marscal/releases/tag/v0.1.1
[0.1.0]: https://github.com/infrarhq/marscal/releases/tag/v0.1.0
