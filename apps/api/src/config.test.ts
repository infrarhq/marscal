import { describe, expect, it } from "vitest";
import { loadConfig, smtpFrom } from "./config.js";

const base = {
  DATABASE_URL: "postgres://localhost/marscal",
  MARSCAL_PUBLIC_URL: "https://cal.example.com",
  MARSCAL_COOKIE_SECRET: "x".repeat(32),
  MARSCAL_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
  OIDC_ISSUER: "https://idp.example.com",
  OIDC_CLIENT_ID: "marscal",
  OIDC_CLIENT_SECRET: "secret",
};

describe("brand name in configuration", () => {
  it("writes the default instance name as Marscal", () => {
    const name = (v?: string) => loadConfig({ ...base, MARSCAL_INSTANCE_NAME: v }).instanceName;
    expect(name("marscal")).toBe("Marscal");
    expect(name(undefined)).toBe("Marscal");
    expect(name("  ")).toBe("Marscal");
    expect(name("Acme EU")).toBe("Acme EU");
  });

  it("sends as Marscal when SMTP_FROM is left out", () => {
    const smtp = loadConfig({ ...base, SMTP_HOST: "smtp.example.com" }).smtp;
    expect(smtp?.from).toBe("Marscal <no-reply@cal.example.com>");
  });

  it("shows Marscal as the sender name, keeping the address as is", () => {
    expect(smtpFrom(undefined, "https://cal.example.com")).toBe(
      "Marscal <no-reply@cal.example.com>",
    );
    expect(smtpFrom("", "https://cal.example.com")).toBe("Marscal <no-reply@cal.example.com>");
    expect(smtpFrom("marscal <no-reply@marscal.io>", "https://x.test")).toBe(
      "Marscal <no-reply@marscal.io>",
    );
    expect(smtpFrom('"marscal" <no-reply@marscal.io>', "https://x.test")).toBe(
      '"Marscal" <no-reply@marscal.io>',
    );
    expect(smtpFrom("Acme EU <cal@acme.eu>", "https://x.test")).toBe("Acme EU <cal@acme.eu>");
    expect(smtpFrom("no-reply@marscal.io", "https://x.test")).toBe("no-reply@marscal.io");
    expect(smtpFrom("marscal team <a@b.c>", "https://x.test")).toBe("marscal team <a@b.c>");
  });
});
