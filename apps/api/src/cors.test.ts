import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarness, databaseAvailable, type Harness } from "./test/harness.js";

const dbUp = await databaseAvailable();

describe.skipIf(!dbUp)("CORS", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h?.close());

  const preflight = (url: string, origin: string) =>
    h.app.inject({
      method: "OPTIONS",
      url,
      headers: { origin, "access-control-request-method": "POST" },
    });

  it("lets allowed websites call the public API without cookies", async () => {
    const res = await preflight("/api/public/forms/waitlist", "https://marscal.example");
    expect(res.headers["access-control-allow-origin"]).toBe("https://marscal.example");
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
  });

  it("lets allowed websites send feedback reports, without cookies", async () => {
    const res = await preflight("/api/feedback", "https://marscal.example");
    expect(res.headers["access-control-allow-origin"]).toBe("https://marscal.example");
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
    expect(
      (await preflight("/api/feedback", "https://evil.example")).headers[
        "access-control-allow-origin"
      ],
    ).toBeUndefined();
    expect(
      (await preflight("/api/feedback/notice", "https://marscal.example")).headers[
        "access-control-allow-origin"
      ],
    ).toBeUndefined();
  });

  it("refuses other origins and every authenticated route", async () => {
    expect(
      (await preflight("/api/public/forms/waitlist", "https://evil.example")).headers[
        "access-control-allow-origin"
      ],
    ).toBeUndefined();
    expect(
      (await preflight("/api/me", "https://marscal.example")).headers[
        "access-control-allow-origin"
      ],
    ).toBeUndefined();
  });
});
