import { IsoDateTime, Nullable, Uuid } from "./common.js";
import { type Static, T } from "./typebox.js";

/** What a connected app, such as Claude or ChatGPT, may do for the person who allowed it. */
export const APP_SCOPES = [
  /** Profile, event types, free times and bookings. */
  "marscal:read",
  /** Make, approve, reject and cancel bookings. */
  "marscal:write",
  /** See and change event types, working hours, time away and workflows. */
  "marscal:manage",
] as const;
export const AppScope = T.Union([
  T.Literal("marscal:read"),
  T.Literal("marscal:write"),
  T.Literal("marscal:manage"),
]);
export type AppScope = Static<typeof AppScope>;

const Param = (maxLength: number) => T.Optional(T.String({ maxLength }));

/** The OAuth parameters an app sends to `/oauth/authorize`. The server checks each of them. */
export const AuthorizationQuery = T.Object({
  response_type: Param(40),
  client_id: Param(500),
  redirect_uri: Param(500),
  scope: Param(500),
  state: Param(1000),
  code_challenge: Param(128),
  code_challenge_method: Param(10),
  resource: Param(500),
});
export type AuthorizationQuery = Static<typeof AuthorizationQuery>;

export const AuthorizationRequest = T.Union([
  T.Object({
    status: T.Literal("consent"),
    /** The name is what the app says about itself. The host is what Marscal verified. */
    name: T.String(),
    host: T.String(),
    /** Where the browser goes next; null when the app runs on the person's own computer. */
    returnHost: Nullable(T.String()),
    scopes: T.Array(AppScope),
  }),
  /** The request cannot be accepted: the app receives the reason at this address. */
  T.Object({ status: T.Literal("redirect"), url: T.String() }),
]);
export type AuthorizationRequest = Static<typeof AuthorizationRequest>;

export const AuthorizationDecision = T.Object(
  {
    request: T.Composite([AuthorizationQuery], { additionalProperties: false }),
    approve: T.Boolean(),
    /** The app gets these only when it asked for them and the person allows them. */
    write: T.Boolean(),
    manage: T.Optional(T.Boolean()),
  },
  { additionalProperties: false },
);
export type AuthorizationDecision = Static<typeof AuthorizationDecision>;

export const AuthorizationResult = T.Object({
  url: T.String(),
  /** The new connection, listed among the connected apps once the app has used its code. */
  id: Nullable(Uuid),
});
export type AuthorizationResult = Static<typeof AuthorizationResult>;

export const ConnectedApp = T.Object({
  id: Uuid,
  name: T.String(),
  host: T.String(),
  scopes: T.Array(AppScope),
  lastUsedAt: Nullable(IsoDateTime),
  createdAt: IsoDateTime,
});
export type ConnectedApp = Static<typeof ConnectedApp>;

/** Replaces what an app may do. Reading stays part of every connection. */
export const ConnectedAppUpdate = T.Object(
  { write: T.Boolean(), manage: T.Boolean() },
  { additionalProperties: false },
);
export type ConnectedAppUpdate = Static<typeof ConnectedAppUpdate>;

export const ConnectedApps = T.Object({
  /** The address people enter in Claude, ChatGPT or another app. */
  serverUrl: T.String(),
  /** False when an administrator turned connected apps off. */
  allowed: T.Boolean(),
  apps: T.Array(ConnectedApp),
});
export type ConnectedApps = Static<typeof ConnectedApps>;
