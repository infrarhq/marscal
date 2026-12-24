import { IsoDateTime, Nullable, Uuid } from "./common.js";
import { type Static, T } from "./typebox.js";

export const SsoProvider = T.Object({
  providerName: T.String({ minLength: 1, maxLength: 80 }),
  issuer: T.String({ format: "uri", maxLength: 2000 }),
  clientId: T.String({ minLength: 1, maxLength: 500 }),
  tokenEndpointAuthMethod: T.Union([
    T.Literal("client_secret_post"),
    T.Literal("client_secret_basic"),
  ]),
  scopes: T.String({ minLength: 1, maxLength: 500 }),
  groupsClaim: T.String({ maxLength: 120 }),
  adminGroups: T.Array(T.String({ minLength: 1, maxLength: 200 }), {
    maxItems: 30,
    uniqueItems: true,
  }),
});
export type SsoProvider = Static<typeof SsoProvider>;
export const SsoDraftInput = T.Object(
  {
    ...SsoProvider.properties,
    revision: T.Integer({ minimum: 0 }),
    secretFromDraftId: T.Optional(Uuid),
    clientSecret: T.Optional(T.String({ minLength: 1, maxLength: 4000 })),
  },
  { additionalProperties: false },
);
export type SsoDraftInput = Static<typeof SsoDraftInput>;
export const SsoConfiguration = T.Intersect([
  SsoProvider,
  T.Object({ id: Nullable(Uuid), secretSet: T.Boolean() }),
]);
export const AuthenticationOverview = T.Object({
  active: Nullable(SsoConfiguration),
  source: T.Union([T.Literal("environment"), T.Literal("organisation"), T.Literal("disabled")]),
  revision: T.Integer(),
  canConfigure: T.Boolean(),
  callbackUrl: T.String(),
  emailRecoveryAvailable: T.Boolean(),
  emailRecoveryReady: T.Boolean(),
  emailVerificationFresh: T.Boolean(),
  recoveryEmail: T.String(),
  draft: Nullable(
    T.Intersect([SsoConfiguration, T.Object({ tested: T.Boolean(), expiresAt: IsoDateTime })]),
  ),
});
export type AuthenticationOverview = Static<typeof AuthenticationOverview>;
export const SsoDraftId = T.Object({ draftId: Uuid }, { additionalProperties: false });
export const SsoRedirect = T.Object({ url: T.String() });
export type SsoRedirect = Static<typeof SsoRedirect>;
export const SsoRecoveryCode = T.Object(
  { code: T.String({ pattern: "^[0-9]{6}$" }) },
  { additionalProperties: false },
);

export const EmailRecoveryOverview = T.Object({
  available: T.Boolean(),
  ready: T.Boolean(),
  fresh: T.Boolean(),
  email: T.String(),
});
export type EmailRecoveryOverview = Static<typeof EmailRecoveryOverview>;
