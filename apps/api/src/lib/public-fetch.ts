import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { promisify } from "node:util";
import { brotliDecompress, gunzip, inflate } from "node:zlib";
import ipaddr from "ipaddr.js";

/** The destination or its answer is not acceptable. The message is safe to show. */
export class FetchRefused extends Error {}

export function publicAddress(address: string): boolean {
  return ipaddr.isValid(address) && ipaddr.process(address).range() === "unicast";
}

export interface PublicFetchOptions {
  /** Self-hosted installations may use servers on their own network. */
  allowPrivate?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
}

const MAX_REDIRECTS = 5;
const decoders: Record<
  string,
  (data: Buffer, options: { maxOutputLength: number }) => Promise<Buffer>
> = {
  gzip: promisify(gunzip),
  "x-gzip": promisify(gunzip),
  deflate: promisify(inflate),
  br: promisify(brotliDecompress),
};

/** Rejects addresses that no request may use; names are checked again when they resolve. */
export function checkUrl(raw: string, allowPrivate = false): URL {
  const url = URL.canParse(raw) ? new URL(raw) : undefined;
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new FetchRefused("Use an http(s) address without credentials");
  if (allowPrivate) return url;
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const literal = ipaddr.isValid(host);
  if (
    literal
      ? !publicAddress(host)
      : !host.includes(".") || /\.(localhost|local|internal)$/i.test(host)
  )
    throw new FetchRefused("The address must be publicly reachable");
  return url;
}

/**
 * `fetch` for addresses that people choose. It connects only to the public address it has
 * just checked, so a name cannot change its answer in between, checks every redirect the
 * same way, and limits time and size, after decompression too.
 */
export function publicFetch(options: PublicFetchOptions = {}) {
  const { allowPrivate = false, timeoutMs = 10_000, maxBytes = 10 * 1024 * 1024 } = options;

  async function once(url: URL, init: RequestInit, signal: AbortSignal): Promise<Response> {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = await lookup(host, { all: true, verbatim: true });
    if (!allowPrivate && addresses.some((a) => !publicAddress(a.address)))
      throw new FetchRefused("The address must be publicly reachable");
    const pinned = addresses.find((a) => a.family === 4) ?? addresses[0];
    if (!pinned) throw new FetchRefused("The address does not resolve");
    const headers = Object.fromEntries(new Headers(init.headers));
    headers["accept-encoding"] = "identity";
    const body = init.body ?? undefined;
    if (body !== undefined && typeof body !== "string") throw new Error("Unsupported request body");
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    return new Promise((resolve, reject) => {
      const req = send(
        url,
        {
          method: init.method ?? "GET",
          headers,
          signal,
          lookup: (_host, opts, done) =>
            opts.all
              ? done(null, [pinned] as never)
              : done(null, pinned.address as never, pinned.family),
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) req.destroy(new FetchRefused("The answer is too large"));
            else chunks.push(chunk);
          });
          res.on("error", reject);
          res.on("end", () => {
            const answer = new Headers();
            for (const [key, value] of Object.entries(res.headers))
              if (value) answer.set(key, Array.isArray(value) ? value.join(", ") : value);
            const status = res.statusCode ?? 500;
            const decode = decoders[answer.get("content-encoding")?.toLowerCase() ?? ""];
            const data = Buffer.concat(chunks);
            (decode && data.length
              ? decode(data, { maxOutputLength: maxBytes })
              : Promise.resolve(data)
            ).then(
              (plain) => {
                const empty = status < 200 || [204, 205, 304].includes(status);
                const response = new Response(empty ? null : new Uint8Array(plain), {
                  status: status < 200 ? 502 : status,
                  headers: answer,
                });
                Object.defineProperty(response, "url", { value: url.href });
                resolve(response);
              },
              () => reject(new FetchRefused("The answer is too large or damaged")),
            );
          });
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  }

  return async (raw: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    let url = checkUrl(raw instanceof Request ? raw.url : String(raw), allowPrivate);
    let current = init;
    for (let hop = 0; ; hop++) {
      const res = await once(url, current, signal);
      const location = res.headers.get("location");
      if (
        init.redirect === "manual" ||
        !location ||
        ![301, 302, 303, 307, 308].includes(res.status)
      )
        return res;
      if (hop >= MAX_REDIRECTS) throw new FetchRefused("Too many redirects");
      const next = checkUrl(new URL(location, url).href, allowPrivate);
      const headers = new Headers(current.headers);
      // A password is for the server the person named, not for wherever it points.
      if (next.origin !== url.origin) headers.delete("authorization");
      current =
        res.status === 303
          ? { ...current, headers, method: "GET", body: undefined }
          : { ...current, headers };
      url = next;
    }
  };
}
