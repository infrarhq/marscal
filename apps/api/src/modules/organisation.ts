import { OrganisationProfile, OrganisationProfileUpdate } from "@marscal/contracts";
import type { FastifyRequest } from "fastify";
import type { AppDeps, TypedApp } from "../app.js";
import { requireAdmin } from "../auth/guard.js";
import { RESERVED_USERNAMES } from "../auth/provision.js";
import { requireCloudTeam } from "../cloud.js";
import type { Config } from "../config.js";
import { type Queryable, withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, forbidden } from "../lib/errors.js";
import { PICTURE_ROUTE, pictureRoutes, replaceImage } from "../lib/images.js";
import { imagePath } from "../lib/people.js";
import { loadSettings } from "./admin.js";

async function loadOrganisation(db: Queryable): Promise<OrganisationProfile> {
  const { rows } = await db.query<Omit<OrganisationProfile, "name">>(
    `SELECT slug, revision, ${imagePath("logo_id")} AS logo FROM organisation_profile WHERE id = true`,
  );
  if (!rows[0]) throw new Error("Organisation profile migration missing");
  return { ...rows[0], name: (await loadSettings(db)).organizationName };
}

/** On the shared service the company address is what tells one organisation's pages from another's. */
async function checkSharedAddress(tx: Queryable, config: Config, slug: string) {
  const current = (await loadOrganisation(tx)).slug;
  if (slug === current) return;
  if (slug) {
    await requireCloudTeam(tx, config);
    const holder = await tx.query("SELECT 1 WHERE marscal_shared.resolve('name', $1) IS NOT NULL", [
      slug,
    ]);
    if (holder.rowCount)
      throw conflict("organisation_slug_taken", "Choose a different organisation address");
    return;
  }
  const inUse = await tx.query(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM teams) OR EXISTS (SELECT 1 FROM routing_forms)
      OR EXISTS (SELECT 1 FROM authentication_settings WHERE active_configuration_id IS NOT NULL)`,
  );
  if (inUse.rowCount)
    throw conflict(
      "organisation_address_in_use",
      "Teams, forms and company sign in use this address. Change it instead of removing it",
    );
}

/** What guests see of the organisation on every public page. */
export async function organisationBrand(db: Queryable, config: Pick<Config, "instanceName">) {
  const { name, logo } = await loadOrganisation(db);
  return { organizationName: name || config.instanceName, organizationLogo: logo };
}

export async function organisationRoutes(app: TypedApp, { db, config }: AppDeps) {
  async function setLogo(req: FastifyRequest, picture: unknown): Promise<OrganisationProfile> {
    const actor = requireAdmin(req);
    if (actor.viaApiKey) throw forbidden("Manage your organisation from the web app");
    return withTx(db, async (tx) => {
      await replaceImage(tx, "organisation", picture);
      await audit(
        tx,
        req,
        "organisation.logo",
        { type: "organisation", id: "instance" },
        { removed: picture === null },
      );
      return loadOrganisation(tx);
    });
  }

  await pictureRoutes(app, (scope) => {
    scope.put(
      "/api/organisation/logo",
      {
        ...PICTURE_ROUTE,
        schema: { ...PICTURE_ROUTE.schema, response: { 200: OrganisationProfile } },
      },
      (req) => setLogo(req, req.body),
    );
  });
  app.delete(
    "/api/organisation/logo",
    { schema: { response: { 200: OrganisationProfile } } },
    (req) => setLogo(req, null),
  );

  app.get(
    "/api/organisation",
    { schema: { response: { 200: OrganisationProfile } } },
    async (req) => {
      requireAdmin(req);
      return loadOrganisation(db);
    },
  );
  app.put(
    "/api/organisation",
    { schema: { body: OrganisationProfileUpdate, response: { 200: OrganisationProfile } } },
    async (req) => {
      const actor = requireAdmin(req);
      if (actor.viaApiKey) throw forbidden("Manage your organisation from the web app");
      if (req.body.slug && RESERVED_USERNAMES.has(req.body.slug))
        throw badRequest("organisation_slug_reserved", "Choose a different organisation address");
      const name = req.body.name.trim();
      if (req.body.slug && !name)
        throw badRequest("organisation_name_required", "Add a public organisation name");
      return withTx(db, async (tx) => {
        if (config.cloud?.shared) await checkSharedAddress(tx, config, req.body.slug);
        const result = await tx.query(
          "UPDATE organisation_profile SET slug = $1, revision = revision + 1 WHERE id = true AND revision = $2 RETURNING revision",
          [req.body.slug, req.body.revision],
        );
        if (!result.rowCount)
          throw conflict(
            "organisation_changed",
            "The organisation changed. Reload before saving again",
          );
        await tx.query(
          `INSERT INTO instance_settings (key, value) VALUES ('general', $1) ON CONFLICT ON CONSTRAINT instance_settings_pkey DO UPDATE SET value = instance_settings.value || EXCLUDED.value, updated_at = now()`,
          [JSON.stringify({ organizationName: name })],
        );
        await audit(
          tx,
          req,
          "organisation.update",
          { type: "organisation", id: "instance" },
          { slug: req.body.slug },
        );
        return loadOrganisation(tx);
      });
    },
  );
}
