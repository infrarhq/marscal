import { IsoDateTime, Nullable, Uuid } from "./common.js";
import { type Static, T } from "./typebox.js";

export const Invitation = T.Object({
  id: Uuid,
  email: T.String(),
  teamId: Nullable(Uuid),
  teamName: Nullable(T.String()),
  expiresAt: IsoDateTime,
  acceptedAt: Nullable(IsoDateTime),
  revokedAt: Nullable(IsoDateTime),
});
export type Invitation = Static<typeof Invitation>;
export const InviteMember = T.Object(
  {
    email: T.String({ format: "email", maxLength: 254 }),
    teamId: T.Optional(Uuid),
  },
  { additionalProperties: false },
);
export type InviteMember = Static<typeof InviteMember>;
export const InvitationsOverview = T.Object({
  available: T.Boolean(),
  emailLogin: T.Boolean(),
  hasInvitedColleagues: T.Boolean(),
  invitations: T.Array(Invitation),
});
export type InvitationsOverview = Static<typeof InvitationsOverview>;
