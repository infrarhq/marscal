import type { CompanyProfile } from "@marscal/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { client, createHarness, databaseAvailable, type Harness } from "./test/harness.js";

const dbUp = await databaseAvailable();
describe.skipIf(!dbUp)("private company profile", () => {
  let h: Harness;
  let admin: ReturnType<typeof client>;
  let member: ReturnType<typeof client>;
  let profile: CompanyProfile;
  beforeAll(async () => {
    h = await createHarness();
    admin = client(
      h,
      await h.login({ subject: "owner", email: "owner@example.com", groups: ["marscal-admins"] }),
    );
    member = client(h, await h.login({ subject: "member", email: "member@example.com" }));
    profile = (await admin("GET", "/api/company")).body;
  });
  afterAll(() => h?.close());

  it("keeps invoicing data private to administrators", async () => {
    expect((await client(h)("GET", "/api/company")).status).toBe(401);
    expect((await member("GET", "/api/company")).status).toBe(403);
    expect((await member("PUT", "/api/company", profile)).status).toBe(403);
    expect(profile).toMatchObject({
      revision: 0,
      legalName: "",
      billingEmail: "",
      countryCode: "",
    });
  });

  it("saves partial drafts without changing public branding or cloud access", async () => {
    const settings = (await admin("GET", "/api/admin/settings")).body;
    const before = (await admin("GET", "/api/cloud")).body;
    const saved = await admin("PUT", "/api/company", {
      ...profile,
      legalName: "  Example Legal Srl  ",
      vatId: "IT01234567890",
      taxId: "01234567890",
      countryCode: "IT",
      recipientCode: "abc1234",
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      legalName: "Example Legal Srl",
      recipientCode: "ABC1234",
      billingEmail: "",
      revision: 1,
    });
    profile = saved.body;
    expect((await admin("GET", "/api/company")).body).toEqual(profile);
    expect((await admin("GET", "/api/admin/settings")).body).toEqual(settings);
    expect((await admin("GET", "/api/cloud")).body).toEqual(before);
    const publicPage = await client(h)("GET", "/api/public/users/owner");
    expect(publicPage.status).toBe(200);
    expect(JSON.stringify(publicPage.body)).not.toContain(profile.vatId);
    expect(JSON.stringify(publicPage.body)).not.toContain(profile.legalName);
    const audit = await h.db.query("SELECT data FROM audit_log WHERE action = 'company.update'");
    expect(audit.rows).toEqual([{ data: {} }]);
  });

  it("rejects unknown fields, invalid countries and malformed contact details", async () => {
    for (const change of [
      { stripeCustomerId: "cus_untrusted" },
      { countryCode: "ZZ" },
      { billingEmail: "bad-email" },
      { certifiedEmail: "bad-email" },
      { recipientCode: "!123456" },
      { legalName: "x".repeat(201) },
    ])
      expect((await admin("PUT", "/api/company", { ...profile, ...change })).status).toBe(400);
    expect((await admin("GET", "/api/company")).body).toEqual(profile);
  });

  it("refuses API key writes and stale concurrent edits", async () => {
    const key = (await admin("POST", "/api/api-keys", { name: "company-test" })).body.key;
    expect((await client(h, key)("PUT", "/api/company", profile)).status).toBe(403);
    const results = await Promise.all([
      admin("PUT", "/api/company", { ...profile, city: "Rome" }),
      admin("PUT", "/api/company", { ...profile, city: "Milan" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    profile = (await admin("GET", "/api/company")).body;
    expect(profile.revision).toBe(2);
    expect(["Rome", "Milan"]).toContain(profile.city);
  });

  it("is available in free cloud Personal without starting a trial or payment", async () => {
    h.config.cloud = { allowedEmails: [], allowedDomains: ["example.com"], hostLimit: 10 };
    const before = (await admin("GET", "/api/cloud")).body;
    expect(before.status).toBe("personal");
    const saved = await admin("PUT", "/api/company", {
      ...profile,
      billingEmail: "accounts@example.com",
      addressLine1: "Via Roma 1",
      addressLine2: "Interno 2",
      postalCode: "00100",
      region: "RM",
      certifiedEmail: "accounts@pec.example.com",
    });
    expect(saved.status).toBe(200);
    expect((await admin("GET", "/api/company")).body).toEqual(saved.body);
    expect((await admin("GET", "/api/cloud")).body).toEqual(before);
    expect((await h.db.query("SELECT count(*)::int AS count FROM jobs")).rows[0]?.count).toBe(0);
  });
});
