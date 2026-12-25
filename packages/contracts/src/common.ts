import { type Static, T, type TSchema } from "./typebox.js";

export const Nullable = <S extends TSchema>(s: S) => T.Union([s, T.Null()]);

export const Slug = T.String({ pattern: "^[a-z0-9][a-z0-9-]{0,62}$" });

/** A slug from a name: "Sales Team Italia" becomes "sales-team-italia". Can be empty. */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 63)
    .replace(/-+$/, "");
}

export const Username = T.String({ pattern: "^[a-z0-9][a-z0-9-]{1,38}$" });
export const IsoDateTime = T.String({ format: "date-time" });
export const IsoDate = T.String({ format: "date" });
export const Uuid = T.String({ format: "uuid" });

export const ErrorBody = T.Object({ error: T.String(), message: T.String() });

/** What a photo or a logo may be. The web app fits what people choose into these limits. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const MAX_IMAGE_BYTES = 512 * 1024;
export const MAX_IMAGE_SIDE = 1024;

/** Address of a picture on this server, without the origin. Null when there is none. */
export const ImagePath = Nullable(T.String());

export const UserSummary = T.Object({
  id: Uuid,
  name: T.String(),
  username: T.String(),
  email: T.String(),
  /** The person's photo. */
  image: ImagePath,
});
export type UserSummary = Static<typeof UserSummary>;

export const TeamRole = T.Union([T.Literal("owner"), T.Literal("admin"), T.Literal("member")]);
export type TeamRole = Static<typeof TeamRole>;

/** An address a guest's browser opens: never `javascript:` or another scheme. */
export const WebUrl = T.String({
  format: "uri",
  pattern: "^[Hh][Tt][Tt][Pp][Ss]?://",
  maxLength: 2048,
});
