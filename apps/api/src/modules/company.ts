import { type CompanyDetails, CompanyProfile, CompanyProfileUpdate } from "@marscal/contracts";
import type { AppDeps, TypedApp } from "../app.js";
import { requireAdmin } from "../auth/guard.js";
import { type Queryable, withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { conflict, forbidden } from "../lib/errors.js";

export const EMPTY_COMPANY: CompanyDetails = {
  legalName: "",
  billingEmail: "",
  vatId: "",
  taxId: "",
  addressLine1: "",
  addressLine2: "",
  postalCode: "",
  city: "",
  region: "",
  countryCode: "",
  recipientCode: "",
  certifiedEmail: "",
};

async function loadCompany(q: Queryable): Promise<CompanyProfile> {
  const { rows } = await q.query<{ details: CompanyDetails; revision: number }>(
    "SELECT details, revision FROM company_profile WHERE id = true",
  );
  const row = rows[0];
  if (!row) throw new Error("Company profile migration missing");
  return { ...EMPTY_COMPANY, ...row.details, revision: row.revision };
}

export async function companyRoutes(app: TypedApp, { db }: AppDeps) {
  app.get("/api/company", { schema: { response: { 200: CompanyProfile } } }, async (req) => {
    requireAdmin(req);
    return loadCompany(db);
  });
  app.put(
    "/api/company",
    { schema: { body: CompanyProfileUpdate, response: { 200: CompanyProfile } } },
    async (req) => {
      const actor = requireAdmin(req);
      if (actor.viaApiKey) throw forbidden("Manage company details from the web app");
      const details: CompanyDetails = { ...EMPTY_COMPANY };
      for (const key of Object.keys(EMPTY_COMPANY) as (keyof CompanyDetails)[])
        details[key] = req.body[key].trim();
      details.recipientCode = details.recipientCode.toUpperCase();
      return withTx(db, async (tx) => {
        const result = await tx.query(
          `UPDATE company_profile SET details = $1, revision = revision + 1, updated_at = now()
           WHERE id = true AND revision = $2 RETURNING revision`,
          [JSON.stringify(details), req.body.revision],
        );
        if (!result.rowCount)
          throw conflict(
            "company_profile_changed",
            "Company details changed. Reload and try again",
          );
        // Record the action without duplicating private invoicing data in the audit log.
        await audit(tx, req, "company.update", { type: "company", id: "instance" });
        return loadCompany(tx);
      });
    },
  );
}
