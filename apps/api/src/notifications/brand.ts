import type { Queryable } from "../db/pool.js";
import { imagePath } from "../lib/people.js";
import { loadSettings } from "../modules/admin.js";
import type { EmailContext } from "./email-layout.js";

/** The box a company logo fits in, in pixels. The booking pages use the same one. */
const BOX = { width: 200, height: 40 };

/**
 * For emails about bookings: the organisation's own logo, if it has one. Emails about accounts,
 * such as a sign in code or an invitation, always show the Marscal logo. Nobody can then use
 * another company's logo in an email to a stranger.
 */
export async function withOrganisation(db: Queryable, ctx: EmailContext): Promise<EmailContext> {
  const { rows } = await db.query<{ logo: string; width: number; height: number }>(
    `SELECT ${imagePath("i.id")} AS logo, i.width, i.height
       FROM organisation_profile p JOIN images i ON i.id = p.logo_id WHERE p.id = true`,
  );
  const image = rows[0];
  if (!image) return ctx;
  const scale = Math.min(BOX.width / image.width, BOX.height / image.height);
  return {
    ...ctx,
    organisation: {
      name: (await loadSettings(db)).organizationName || ctx.instanceName,
      logo: {
        url: `${ctx.publicUrl.replace(/\/$/, "")}${image.logo}`,
        width: Math.max(1, Math.round(image.width * scale)),
        height: Math.max(1, Math.round(image.height * scale)),
      },
    },
  };
}
