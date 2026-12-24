import { describe, expect, it } from "vitest";
import { publicAddress } from "../lib/public-fetch.js";
import { oidcPublicFetch, publicIssuer } from "./oidc-http.js";

describe("OIDC public network policy", () => {
  it("rejects local, private, mapped, link-local, reserved and non-HTTPS destinations", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.1.1",
      "172.16.1.1",
      "192.168.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "224.0.0.1",
    ])
      expect(publicAddress(address), address).toBe(false);
    expect(publicAddress("1.1.1.1")).toBe(true);
    expect(publicAddress("2606:4700:4700::1111")).toBe(true);
    for (const issuer of [
      "http://public.example",
      "https://localhost",
      "https://idp.local",
      "https://metadata.internal",
      "https://127.0.0.1",
      "https://user:pass@idp.example",
      "https://idp.example:8443",
      "https://idp.example?secret=1",
      "https://idp.example#issuer",
    ])
      expect(() => publicIssuer(issuer), issuer).toThrow();
    expect(publicIssuer("https://idp.example/oidc").href).toBe("https://idp.example/oidc");
  });
  it("refuses private endpoints before making an HTTP request", async () => {
    await expect(
      oidcPublicFetch("https://169.254.169.254/latest/meta-data", {
        method: "GET",
        headers: {},
        body: undefined,
        redirect: "manual",
      }),
    ).rejects.toThrow();
  });
});
