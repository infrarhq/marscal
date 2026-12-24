import { lookup } from "node:dns/promises";
import { request } from "node:https";
import ipaddr from "ipaddr.js";
import type * as oidc from "openid-client";
import { publicAddress } from "../lib/public-fetch.js";

export function publicIssuer(raw: string): URL {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (url.port && url.port !== "443")
  )
    throw new Error("Use a public HTTPS issuer URL without a query, fragment or custom port");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "localhost" ||
    /\.(localhost|local|internal)$/.test(host) ||
    (ipaddr.isValid(host) && ipaddr.process(host).range() !== "unicast")
  )
    throw new Error("The SSO provider must be publicly reachable");
  return url;
}

export function publicEndpoint(raw: string): URL {
  const url = new URL(raw);
  if (url.username || url.password || url.hash) throw new Error("Invalid SSO endpoint");
  publicIssuer(`${url.origin}${url.pathname}`);
  return url;
}

/** Public HTTPS only, pinned DNS, no redirects, bounded response size and TLS verification. */
export const oidcPublicFetch: NonNullable<
  oidc.DiscoveryRequestOptions[typeof oidc.customFetch]
> = async (raw, options) => {
  const url = publicEndpoint(raw);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => !publicAddress(entry.address)))
    throw new Error("SSO endpoints cannot access private networks");
  const pinned = addresses.find((entry) => entry.family === 4) ?? addresses[0];
  if (!pinned) throw new Error("SSO endpoint did not resolve");
  const body =
    options.body === undefined
      ? undefined
      : options.body instanceof URLSearchParams
        ? options.body.toString()
        : options.body;
  if (body !== undefined && typeof body !== "string")
    throw new Error("Unsupported SSO request body");
  return new Promise<Response>((resolve, reject) => {
    const req = request(
      url,
      {
        method: options.method,
        headers: { ...options.headers, "accept-encoding": "identity" },
        signal: options.signal
          ? AbortSignal.any([options.signal, AbortSignal.timeout(10_000)])
          : AbortSignal.timeout(10_000),
        lookup: (_hostname, opts, done) =>
          done(null, opts.all ? [pinned] : pinned.address, pinned.family),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 1024 * 1024) {
            req.destroy(new Error("SSO response is too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () => {
          const headers = new Headers();
          for (const [key, value] of Object.entries(res.headers))
            if (value) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
          resolve(
            new Response(new Uint8Array(Buffer.concat(chunks)), {
              status: res.statusCode ?? 500,
              headers,
            }),
          );
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
};
