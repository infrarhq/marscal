import { ImagePath } from "./common.js";
import { type Static, T } from "./typebox.js";

export const OrganisationProfile = T.Object({
  name: T.String(),
  slug: T.String(),
  /** Shown on the public pages of the organisation. */
  logo: ImagePath,
  revision: T.Integer({ minimum: 0 }),
});
export type OrganisationProfile = Static<typeof OrganisationProfile>;
export const OrganisationProfileUpdate = T.Object(
  {
    name: T.String({ maxLength: 120 }),
    slug: T.Union([
      T.Literal(""),
      T.String({ minLength: 2, maxLength: 39, pattern: "^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$" }),
    ]),
    revision: T.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type OrganisationProfileUpdate = Static<typeof OrganisationProfileUpdate>;

/** SCIM provisioning for one organisation. The token is shown once, when it is created. */
export const ScimOverview = T.Object({
  /** False where the operator configures SCIM for the whole instance. */
  managed: T.Boolean(),
  enabled: T.Boolean(),
  url: T.String(),
  token: T.Optional(T.String()),
});
export type ScimOverview = Static<typeof ScimOverview>;

/** Booking links are independent of the cloud plan and use the instance's chosen namespace. */
export const publicPath = (organisationSlug: string, path: string) =>
  `${organisationSlug ? `/${organisationSlug}` : ""}${path}`;

export const RESERVED_PUBLIC_NAMES = new Set([
  "app",
  "api",
  "login",
  "logout",
  "team",
  "teams",
  "booking",
  "admin",
  "assets",
  "healthz",
  "settings",
  "embed",
  "forms",
  "docs",
  "metrics",
  "scim",
  "embed.js",
  "brand",
  "privacy",
  "company",
  "billing",
  "organisation",
  "mcp",
  "oauth",
]);
export type PublicAddress = { embedded: boolean } & (
  | { kind: "user" | "team"; slug: string; event?: string }
  | { kind: "form"; slug: string }
  | { kind: "booking"; uid: string }
);

/** Resolves only the current address. No previous namespace or redirect aliases. */
export function parsePublicPath(pathname: string, organisationSlug: string): PublicAddress | null {
  let parts: string[];
  try {
    parts = pathname.replace(/\/$/, "").split("/").slice(1).map(decodeURIComponent);
  } catch {
    return null;
  }
  const embedded = parts[0] === "embed";
  if (embedded) parts.shift();
  if (organisationSlug && parts.shift() !== organisationSlug) return null;
  const [first, second, third] = parts;
  if (first === "booking" && second && /^[a-zA-Z0-9_-]+$/.test(second) && parts.length === 2)
    return { kind: "booking", uid: second, embedded };
  if (!first || parts.some((part) => !/^[a-zA-Z0-9-]+$/.test(part))) return null;
  if (first === "team" && second && parts.length >= 2 && parts.length <= 3)
    return { kind: "team", slug: second, event: third, embedded };
  if (first === "forms" && second && parts.length === 2)
    return { kind: "form", slug: second, embedded };
  if (RESERVED_PUBLIC_NAMES.has(first) || parts.length > 2) return null;
  return { kind: "user", slug: first, event: second, embedded };
}
