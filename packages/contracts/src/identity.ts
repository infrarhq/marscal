import {
  ImagePath,
  IsoDateTime,
  Nullable,
  Slug,
  TeamRole,
  Username,
  UserSummary,
  Uuid,
} from "./common.js";
import { type Static, T } from "./typebox.js";

export const AuthMethod = T.Union([T.Literal("sso"), T.Literal("email")]);
export type AuthMethod = Static<typeof AuthMethod>;

// ── Me ──────────────────────────────────────────────────────────────────────

export const Me = T.Object({
  organisationSlug: T.String(),
  /** Empty until an administrator sets it. */
  organisationName: T.String(),
  organisationLogo: ImagePath,
  deployment: T.Union([T.Literal("self_hosted"), T.Literal("cloud")]),
  id: Uuid,
  email: T.String(),
  name: T.String(),
  username: T.String(),
  timezone: T.String(),
  timeFormat: T.Union([T.Literal(12), T.Literal(24)]),
  bio: T.String(),
  image: ImagePath,
  isAdmin: T.Boolean(),
  setupDismissed: T.Boolean(),
  idpGroups: T.Array(T.String()),
  destinationCalendarId: Nullable(Uuid),
  teams: T.Array(T.Object({ id: Uuid, slug: T.String(), name: T.String(), role: TeamRole })),
  /** How the account signs in: the identity provider, or a code sent by email. */
  authMethod: AuthMethod,
  ssoLinked: T.Boolean(),
  security: T.Object({
    totp: T.Boolean(),
    passkeys: T.Integer(),
    recoveryCodesLeft: T.Integer(),
    /** The instance requires two-factor and the account has none: only security settings work. */
    enrollmentRequired: T.Boolean(),
    /** Suggest a second factor: email account, none yet, has bookings, not dismissed. */
    suggest: T.Boolean(),
  }),
});
export type Me = Static<typeof Me>;

export const UpdateMe = T.Object(
  {
    name: T.Optional(T.String({ minLength: 1, maxLength: 120 })),
    username: T.Optional(Username),
    timezone: T.Optional(T.String({ minLength: 1 })),
    timeFormat: T.Optional(T.Union([T.Literal(12), T.Literal(24)])),
    bio: T.Optional(T.String({ maxLength: 1000 })),
    setupDismissed: T.Optional(T.Boolean()),
  },
  { additionalProperties: false },
);
export type UpdateMe = Static<typeof UpdateMe>;

export const AuthConfig = T.Object({
  /** Only the managed cloud displays its own service documents. */
  deployment: T.Union([T.Literal("self_hosted"), T.Literal("cloud")]),
  /** Many organisations share this origin: sign in and team pages need a company address. */
  shared: T.Boolean(),
  organisationSlug: T.String(),
  /** Label of the SSO button; null when SSO is not configured. */
  providerName: Nullable(T.String()),
  /** Sign in with a code sent by email (and optional two-factor). */
  emailLogin: T.Boolean(),
  instanceName: T.String(),
  calendarProviders: T.Object({ google: T.Boolean(), microsoft: T.Boolean() }),
  /** Whether this server can forward feedback; false hides the button. */
  feedback: T.Boolean(),
  /** Where to get this instance's source code; null hides the link. */
  sourceUrl: Nullable(T.String()),
});
export type AuthConfig = Static<typeof AuthConfig>;

/** Version of the managed service documents, as published in apps/landing/src/legal.json. */
export const LEGAL_VERSION = "2026-12-25T08:36";

// ── Email sign in and two-factor ────────────────────────────────────────────

export const EmailLoginStart = T.Object(
  {
    email: T.String({ format: "email", maxLength: 254 }),
    /** From the invitation link: join that organisation. */
    invitation: T.Optional(Uuid),
  },
  { additionalProperties: false },
);
export type EmailLoginStart = Static<typeof EmailLoginStart>;

/** Always the same answer, whether or not the address has an account. */
export const EmailLoginStarted = T.Object({ sent: T.Literal(true) });

export const EmailLoginVerify = T.Object(
  {
    email: T.String({ format: "email", maxLength: 254 }),
    code: T.String({ pattern: "^[0-9]{6}$" }),
    invitation: T.Optional(Uuid),
    /** Browser time zone and language, used when the account is created. */
    timezone: T.Optional(T.String({ maxLength: 64 })),
    /** Long enough for the request of an app that wants to connect. */
    returnTo: T.Optional(T.String({ maxLength: 4000 })),
    /** The version of the service documents the person accepted to open a workspace. */
    acceptTerms: T.Optional(T.String({ maxLength: 20 })),
  },
  { additionalProperties: false },
);
export type EmailLoginVerify = Static<typeof EmailLoginVerify>;

export const LoginResult = T.Union([
  T.Object({ status: T.Literal("signed_in"), returnTo: T.String() }),
  /** Second step: a passkey, an authenticator code or a recovery code. */
  T.Object({
    status: T.Literal("mfa_required"),
    methods: T.Object({ totp: T.Boolean(), passkey: T.Boolean() }),
  }),
]);
export type LoginResult = Static<typeof LoginResult>;

export const EmailLoginResult = T.Union([
  /** A new workspace: accept the terms, then send the same code again. */
  T.Object({ status: T.Literal("terms_required"), version: T.String() }),
  LoginResult,
]);
export type EmailLoginResult = Static<typeof EmailLoginResult>;

/** A 6 digit authenticator code or a recovery code (xxxx-xxxx). */
export const MfaCode = T.Object(
  { code: T.String({ minLength: 6, maxLength: 20 }) },
  { additionalProperties: false },
);
export type MfaCode = Static<typeof MfaCode>;

/** WebAuthn JSON from @simplewebauthn/browser, passed through untouched. */
export const WebAuthnJson = T.Record(T.String(), T.Unknown());
/** Options for navigator.credentials (PublicKeyCredential*OptionsJSON). */
export const WebAuthnOptions = T.Unknown();

export const PasskeyAssertion = T.Object(
  { response: WebAuthnJson },
  { additionalProperties: false },
);
export type PasskeyAssertion = Static<typeof PasskeyAssertion>;

export const Passkey = T.Object({
  id: Uuid,
  name: T.String(),
  /** Synced across the user's devices (iCloud Keychain, Google Password Manager). */
  backedUp: T.Boolean(),
  createdAt: IsoDateTime,
  lastUsedAt: Nullable(IsoDateTime),
});
export type Passkey = Static<typeof Passkey>;

export const PasskeyRegistration = T.Object(
  { name: T.String({ minLength: 1, maxLength: 60 }), response: WebAuthnJson },
  { additionalProperties: false },
);
export type PasskeyRegistration = Static<typeof PasskeyRegistration>;

export const PasskeyRename = T.Object(
  { name: T.String({ minLength: 1, maxLength: 60 }) },
  { additionalProperties: false },
);
export type PasskeyRename = Static<typeof PasskeyRename>;

export const TotpSetup = T.Object({
  /** Base32 secret for manual entry. */
  secret: T.String(),
  /** otpauth:// URI to show as a QR code. */
  otpauthUrl: T.String(),
});
export type TotpSetup = Static<typeof TotpSetup>;

/**
 * Returned when a second factor is added. Recovery codes are shown once: they
 * are set when the first factor is added (null afterwards) or regenerated.
 */
export const FactorAdded = T.Object({ recoveryCodes: Nullable(T.Array(T.String())) });
export type FactorAdded = Static<typeof FactorAdded>;

export const PasskeyCreated = T.Object({
  passkey: Passkey,
  recoveryCodes: Nullable(T.Array(T.String())),
});
export type PasskeyCreated = Static<typeof PasskeyCreated>;

export const RecoveryCodes = T.Object({ recoveryCodes: T.Array(T.String()) });
export type RecoveryCodes = Static<typeof RecoveryCodes>;

export const LogoutResult = T.Object({ redirectUrl: Nullable(T.String()) });
export type LogoutResult = Static<typeof LogoutResult>;

// ── Teams and IdP groups ────────────────────────────────────────────────────

export const Team = T.Object({
  id: Uuid,
  slug: T.String(),
  name: T.String(),
  description: T.String(),
  myRole: Nullable(TeamRole),
  memberCount: T.Integer(),
});
export type Team = Static<typeof Team>;

export const TeamInput = T.Object(
  {
    slug: Slug,
    name: T.String({ minLength: 1, maxLength: 120 }),
    description: T.Optional(T.String({ maxLength: 2000 })),
  },
  { additionalProperties: false },
);
export type TeamInput = Static<typeof TeamInput>;

export const MembershipSource = T.Union([T.Literal("manual"), T.Literal("idp"), T.Literal("scim")]);

export const TeamMember = T.Object({
  user: UserSummary,
  role: TeamRole,
  /** `idp` and `scim` memberships follow group mappings and resync automatically. */
  source: MembershipSource,
});
export type TeamMember = Static<typeof TeamMember>;

export const SetMember = T.Object({ role: TeamRole }, { additionalProperties: false });

export const GroupMapping = T.Object({
  id: Uuid,
  idpGroup: T.String(),
  teamId: Uuid,
  role: TeamRole,
});
export type GroupMapping = Static<typeof GroupMapping>;

export const GroupMappingInput = T.Object(
  { idpGroup: T.String({ minLength: 1, maxLength: 200 }), teamId: Uuid, role: TeamRole },
  { additionalProperties: false },
);
export type GroupMappingInput = Static<typeof GroupMappingInput>;

// ── API keys ────────────────────────────────────────────────────────────────

export const ApiKey = T.Object({
  id: Uuid,
  name: T.String(),
  prefix: T.String(),
  lastUsedAt: Nullable(IsoDateTime),
  expiresAt: Nullable(IsoDateTime),
  createdAt: IsoDateTime,
});
export type ApiKey = Static<typeof ApiKey>;

export const ApiKeyInput = T.Object(
  {
    name: T.String({ minLength: 1, maxLength: 100 }),
    expiresInDays: T.Optional(Nullable(T.Integer({ minimum: 1, maximum: 3650 }))),
  },
  { additionalProperties: false },
);
export type ApiKeyInput = Static<typeof ApiKeyInput>;

/** Returned once at creation; only a hash is stored. */
export const ApiKeyCreated = T.Intersect([ApiKey, T.Object({ key: T.String() })]);
export type ApiKeyCreated = Static<typeof ApiKeyCreated>;

// ── Administration ──────────────────────────────────────────────────────────

export const AdminUser = T.Object({
  id: Uuid,
  name: T.String(),
  email: T.String(),
  username: T.String(),
  image: ImagePath,
  isAdmin: T.Boolean(),
  disabled: T.Boolean(),
  idpGroups: T.Array(T.String()),
  /** Pre-provisioned through SCIM and never signed in yet. */
  pending: T.Boolean(),
  authMethod: AuthMethod,
  /** Has a passkey or an authenticator app (email accounts only). */
  twoFactor: T.Boolean(),
  createdAt: IsoDateTime,
});
export type AdminUser = Static<typeof AdminUser>;

export const AdminUserUpdate = T.Object(
  { isAdmin: T.Optional(T.Boolean()), disabled: T.Optional(T.Boolean()) },
  { additionalProperties: false },
);
export type AdminUserUpdate = Static<typeof AdminUserUpdate>;

export const AuditEntry = T.Object({
  id: T.String(),
  actor: Nullable(UserSummary),
  action: T.String(),
  targetType: Nullable(T.String()),
  targetId: Nullable(T.String()),
  data: T.Record(T.String(), T.Unknown()),
  ip: Nullable(T.String()),
  createdAt: IsoDateTime,
});
export type AuditEntry = Static<typeof AuditEntry>;

export const InstanceSettings = T.Object({
  /** Shown on public pages and in emails. */
  organizationName: T.String({ maxLength: 120 }),
  /** Optional footer note on public booking pages (privacy notice, contact). */
  bookingFooter: T.String({ maxLength: 500 }),
  /** Email accounts must add a passkey or an authenticator app before using marscal. */
  requireTwoFactor: T.Boolean(),
  /** Members may let apps such as Claude and ChatGPT use Marscal for them. */
  allowConnectedApps: T.Boolean(),
});
export type InstanceSettings = Static<typeof InstanceSettings>;

/** Fields left out keep their current value. */
export const InstanceSettingsUpdate = T.Partial(InstanceSettings, { additionalProperties: false });
export type InstanceSettingsUpdate = Static<typeof InstanceSettingsUpdate>;
