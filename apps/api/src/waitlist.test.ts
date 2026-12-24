import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { client, createHarness, databaseAvailable, type Harness } from "./test/harness.js";

const dbUp = await databaseAvailable();

describe.skipIf(!dbUp)("production waitlist admission", () => {
  let h: Harness;
  let owner: ReturnType<typeof client>;
  const codeFor = (email: string) => {
    const code = h.mailer.sent.findLast((m) => m.to === email)?.subject.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error("Missing test login code");
    return code;
  };
  beforeAll(async () => {
    h = await createHarness();
    owner = client(
      h,
      await h.login({
        subject: "operator",
        email: "operator@example.com",
        groups: ["marscal-admins"],
      }),
    );
    const guest = client(h);
    await guest("POST", "/api/auth/email/start", { email: "admitted@example.com" });
    expect(
      (
        await guest("POST", "/api/auth/email/verify", {
          email: "admitted@example.com",
          code: codeFor("admitted@example.com"),
        })
      ).status,
    ).toBe(200);
    await guest("POST", "/api/auth/email/start", { email: "inflight@example.com" });
    h.config.waitlistOnly = true;
  });
  afterAll(() => h?.close());

  it("does not send a code or register an unknown email", async () => {
    const guest = client(h);
    const count = h.mailer.sent.length;
    expect(
      (await guest("POST", "/api/auth/email/start", { email: "new@example.com" })).body,
    ).toEqual({ sent: true });
    expect(h.mailer.sent).toHaveLength(count);
    expect(
      (await guest("POST", "/api/auth/email/verify", { email: "new@example.com", code: "123456" }))
        .status,
    ).toBe(400);
    expect((await h.db.query("SELECT 1 FROM users WHERE email = 'new@example.com'")).rowCount).toBe(
      0,
    );
  });

  it("rejects a signup code issued before the gate closed", async () => {
    expect(
      (
        await client(h)("POST", "/api/auth/email/verify", {
          email: "inflight@example.com",
          code: codeFor("inflight@example.com"),
        })
      ).status,
    ).toBe(400);
    expect(
      (await h.db.query("SELECT 1 FROM users WHERE email = 'inflight@example.com'")).rowCount,
    ).toBe(0);
  });

  it("keeps existing email accounts accessible", async () => {
    const guest = client(h);
    await guest("POST", "/api/auth/email/start", { email: "admitted@example.com" });
    const result = await guest("POST", "/api/auth/email/verify", {
      email: "admitted@example.com",
      code: codeFor("admitted@example.com"),
    });
    expect(result.body.status).toBe("signed_in");
  });

  it("rejects a new SSO identity even if it claims an admin group", async () => {
    await expect(
      h.login({ subject: "unknown", email: "unknown@example.com", groups: ["marscal-admins"] }),
    ).rejects.toThrow("waitlist_only");
    expect(
      (await h.db.query("SELECT 1 FROM users WHERE email = 'unknown@example.com'")).rowCount,
    ).toBe(0);
  });

  it("keeps existing SSO operators accessible", async () => {
    expect(
      await h.login({
        subject: "operator",
        email: "operator@example.com",
        groups: ["marscal-admins"],
      }),
    ).toBeTruthy();
  });

  it("accepts waitlist responses without creating an account", async () => {
    const form = await owner("POST", "/api/routing-forms", {
      slug: "waitlist",
      name: "Waitlist",
      fields: [{ id: "email", label: "Email", type: "email", required: true }],
      routes: [],
      fallback: { type: "message", message: "Thanks" },
    });
    expect(form.status, JSON.stringify(form.body)).toBe(201);
    const response = await client(h)("POST", "/api/public/forms/waitlist", {
      responses: { email: "waiting@example.com" },
    });
    expect(response.status).toBe(200);
    expect(
      (await h.db.query("SELECT 1 FROM routing_form_responses WHERE form_id = $1", [form.body.id]))
        .rowCount,
    ).toBe(1);
    expect(
      (await h.db.query("SELECT 1 FROM users WHERE email = 'waiting@example.com'")).rowCount,
    ).toBe(0);
  });
});
