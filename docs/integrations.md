# Integrations

## Calendars

**CalDAV** needs no setup: people enter the server address and an app password in
**Settings → Calendars**.

**Google and Microsoft 365** need an OAuth app for the installation. Set
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, or `MICROSOFT_CLIENT_ID`,
`MICROSOFT_CLIENT_SECRET` and `MICROSOFT_TENANT`. Register these redirect addresses:

- `https://<marscal>/api/calendars/google/callback`
- `https://<marscal>/api/calendars/microsoft/callback`

There is no switch for this in the administration pages: restart Marscal after setting the variables.
For Microsoft:

1. In the Microsoft Entra admin center open **App registrations** and select **New registration**.
   To accept company and personal accounts choose **Any Entra ID Tenant + Personal Microsoft
   accounts** and keep `MICROSOFT_TENANT` at `common`.
2. Add the redirect address above for the platform **Web**.
3. Create a client secret under **Certificates & secrets**. It lasts at most 24 months: replace it
   before it expires, or every Microsoft calendar stops.

Marscal asks for the delegated permissions `offline_access`, `openid`, `email`, `User.Read` and
`Calendars.ReadWrite`. Many companies let only their Microsoft administrator approve calendar
access. People there see a request for approval until that administrator accepts it.

Busy time in any connected calendar blocks slots. Bookings are written to the destination
calendar and removed when cancelled. Failed writes are retried, and a new destination takes
over the upcoming bookings.

Accounts are checked every hour. When one stops working, its owner gets an email and can
reconnect it with its settings kept. New calendars appear by themselves: the person's own ones
block slots at once, those that others share only after the person turns them on.

**Calendar review** compares all of a person's calendars and suggests what to change: which ones
block bookings, which are only listed and which to ignore. It is off by default and
`MARSCAL_CALENDAR_REVIEW` turns it on for some people or for everybody. While the page is open,
Marscal reads the titles and times of the next three months, never guests, notes or places, and
stores none of it. It changes nothing in the connected calendars.

## Meeting links

An event can use Google Meet or Microsoft Teams through the host's destination calendar, a
link generated from `MARSCAL_VIDEO_URL_TEMPLATE` (Jitsi, kMeet or any address containing
`{uuid}`), a fixed link, an address or a phone call. Before a meeting starts the organiser can
change its link in **Bookings**. Guests receive an updated invitation.

## Webhooks

Each delivery is a JSON `POST` with the headers `x-marscal-event` and
`x-marscal-signature: sha256=<hex>`: the HMAC SHA-256 of the raw body with the secret of the
webhook. Compare it in constant time:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`);
const received = Buffer.from(req.headers["x-marscal-signature"] ?? "");
const valid = expected.length === received.length && timingSafeEqual(expected, received);
```

Failed deliveries are retried and listed in a log. Private network targets are refused unless
`MARSCAL_WEBHOOKS_ALLOW_PRIVATE=true`.

## API

Create a key in **Settings → API keys**. The OpenAPI reference of your installation is at
`/api/docs`.

## Connected apps

People can use Marscal from Claude, ChatGPT, Codex, Claude Code and other apps that support the
[Model Context Protocol](https://modelcontextprotocol.io). The address is `https://<marscal>/mcp`.
**Settings → Connected apps** shows it with the steps for each app, and lists the connections.

There is nothing to configure on the server. An app that runs in the cloud, such as Claude or
ChatGPT on the web, must be able to reach the server from the internet. Codex and Claude Code run
on the person's computer and can also use a private address:

```sh
claude mcp add --transport http marscal https://<marscal>/mcp
codex mcp add marscal --url https://<marscal>/mcp
```

The person signs in to Marscal, sees which app asks and chooses what it may do. Reading is always
part of it. Changing bookings and changing the setup are two separate choices, and the second one is
off until the person turns it on. The app then acts as that person and sees what they see:

| Permission | Tools |
|---|---|
| Read (`marscal:read`) | `get_me`, `list_event_types`, `get_event_type`, `find_available_slots`, `list_bookings`, `get_booking` |
| Change bookings (`marscal:write`). Guests get the usual emails | `create_booking`, `confirm_booking`, `reject_booking`, `cancel_booking`, `request_reschedule` |
| Change the setup (`marscal:manage`): event types | `create_event_type`, `update_event_type`, `delete_event_type` |
| Change the setup: working hours | `list_schedules`, `create_schedule`, `update_schedule`, `set_special_dates`, `delete_schedule` |
| Change the setup: time away | `list_time_away`, `add_time_away`, `delete_time_away` |
| Change the setup: workflows | `list_workflows`, `create_workflow`, `update_workflow`, `delete_workflow` |

A connection from before a permission existed does not get it by itself. People add or remove
permissions later with **Change access** in the menu of the app, in **Settings → Connected apps**. It
applies at once and the app stays connected.

Some settings stay in Marscal. An app cannot make a workflow that writes to a fixed address, change
the page guests see after booking, create team event types or choose their hosts. A reminder applies
to bookings made or moved after it was created. An app can also apply it to bookings already made, when
you ask for it.

A connection can make 60 changes in an hour. Each change is in the audit log with the name of the
app. A connection that is not used for 30 days ends. People disconnect an app in **Settings →
Connected apps**, and an administrator can turn all of them off in **Organisation → Advanced**.

The app receives booking data, including the names, email addresses, notes and answers of guests.
What happens to it there depends on the terms of that app. Decide whether that fits your
organisation before people connect one.

A reverse proxy must forward `/mcp`, `/oauth/` and `/.well-known/oauth-` to Marscal, along with
everything else.

## Embeds

Booking pages can be embedded inline, in a popup or behind a floating button. Copy the code
from an event type. `MARSCAL_EMBED_ORIGINS` limits which sites may do it.

## Metrics

Prometheus metrics are at `/metrics`. Set `MARSCAL_METRICS_TOKEN` to require a bearer token.
