# Integrations

## Calendars

**CalDAV** needs no setup: people enter the server address and an app password in
**Settings → Calendars**.

**Google and Microsoft 365** need an OAuth app for the installation. Set
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, or `MICROSOFT_CLIENT_ID`,
`MICROSOFT_CLIENT_SECRET` and `MICROSOFT_TENANT`. Register these redirect addresses:

- `https://<marscal>/api/calendars/google/callback`
- `https://<marscal>/api/calendars/microsoft/callback`

Busy time in any connected calendar blocks slots. Bookings are written to the destination
calendar and removed when cancelled. Failed writes are retried, and a new destination takes
over the upcoming bookings.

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

## Embeds

Booking pages can be embedded inline, in a popup or behind a floating button. Copy the code
from an event type. `MARSCAL_EMBED_ORIGINS` limits which sites may do it.

## Metrics

Prometheus metrics are at `/metrics`. Set `MARSCAL_METRICS_TOKEN` to require a bearer token.
