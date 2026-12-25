/**
 * The only module that opens outbound connections to a remote provider.
 * Every hop is checked: opt-in, https, exact host allowlist, and the address that is
 * actually connected to, so DNS rebinding cannot reach a private service.
 */
import { lookup as dnsLookup } from "node:dns";
import type { LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { AppError } from "../contracts/errors.ts";

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(net, bits, "ipv4");
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
const reservedV6 = new BlockList();
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) reservedV6.addSubnet(net, bits, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) return publicV6.check(address, "ipv6") && !reservedV6.check(address, "ipv6");
  return false;
}

export type Resolver = (hostname: string) => Promise<LookupAddress[]>;

const systemResolver: Resolver = (hostname) => new Promise((resolve, reject) => {
  dnsLookup(hostname, { all: true }, (error, addresses) => (error ? reject(error) : resolve(addresses)));
});

export interface EgressOptions {
  allowedHosts: readonly string[];
  /** Read before every request, so switching the network off takes effect at once. */
  isEnabled: () => boolean;
  resolve?: Resolver;
  /** Exact origins of local fixture servers. Only tests set this. */
  testOrigins?: readonly string[];
  /** Sends an already checked https origin to a local fixture server. Only tests set this. */
  testRoutes?: Readonly<Record<string, string>>;
  maxConcurrent?: number;
}

export interface EgressRequest {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface EgressResponse { status: number; headers: Record<string, string>; body: Uint8Array; url: string }

export interface EgressLogEntry { at: string; method: string; host: string; path: string; status: number | string; bytes: number; ms: number }

const MAX_REDIRECTS = 3;

export class Egress {
  /** Recent requests without query strings or bodies, shown in the interface. */
  readonly log: EgressLogEntry[] = [];
  readonly #options: EgressOptions;
  #active = 0;
  readonly #waiting: Array<() => void> = [];

  constructor(options: EgressOptions) { this.#options = options; }

  /** Checks a URL without connecting. */
  check(raw: string | URL): URL {
    let url: URL;
    try { url = new URL(raw); } catch { throw new AppError("EGRESS_BLOCKED", "Blocked an invalid address.", 403); }
    if (this.#options.testOrigins?.includes(url.origin)) return url;
    if (url.protocol !== "https:") throw new AppError("EGRESS_BLOCKED", "Blocked a request that was not https.", 403);
    if (url.username || url.password) throw new AppError("EGRESS_BLOCKED", "Blocked a URL containing credentials.", 403);
    if (url.port !== "") throw new AppError("EGRESS_BLOCKED", "Blocked a request to a non-standard port.", 403);
    if (!this.#options.allowedHosts.includes(url.hostname)) {
      throw new AppError("EGRESS_BLOCKED", `Blocked a request to a host that is not on the allowlist: ${url.hostname.slice(0, 100)}`, 403);
    }
    return url;
  }

  async request(raw: string | URL, request: EgressRequest): Promise<EgressResponse> {
    const limit = this.#options.maxConcurrent ?? 4;
    if (this.#active >= limit) await new Promise<void>((resolve) => this.#waiting.push(resolve));
    else this.#active++;
    try {
      return await this.#follow(raw, request);
    } finally {
      const next = this.#waiting.shift();
      if (next) next(); else this.#active--;
    }
  }

  async #follow(raw: string | URL, request: EgressRequest): Promise<EgressResponse> {
    const deadline = AbortSignal.timeout(request.timeoutMs);
    const signal = request.signal ? AbortSignal.any([deadline, request.signal]) : deadline;
    let target = String(raw);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!this.#options.isEnabled()) throw new AppError("NETWORK_OFF", "Online references are switched off. Turn on network access to use them.", 403);
      const url = this.check(target);
      const started = performance.now();
      const entry: EgressLogEntry = { at: new Date().toISOString(), method: request.method ?? "GET", host: url.host, path: url.pathname, status: "failed", bytes: 0, ms: 0 };
      this.log.push(entry);
      if (this.log.length > 100) this.log.shift();
      try {
        const route = this.#options.testRoutes?.[url.origin];
        const response = await this.#once(route ? new URL(url.pathname + url.search, route) : url, request, signal, route !== undefined);
        entry.status = response.status;
        entry.bytes = response.body.length;
        if (response.status < 300 || response.status >= 400 || response.status === 304) return response;
        const location = response.headers.location;
        if (!location || request.method === "POST") throw new AppError("UPSTREAM_REDIRECT", "The provider sent an unexpected redirect.", 502);
        target = new URL(location, url).href;
      } catch (error) {
        if (error instanceof AppError) { entry.status = error.code; throw error; }
        if (deadline.aborted) { entry.status = "UPSTREAM_TIMEOUT"; throw new AppError("UPSTREAM_TIMEOUT", "The provider took too long to respond.", 504); }
        throw new AppError("UPSTREAM_UNREACHABLE", "The provider could not be reached.", 502);
      } finally {
        entry.ms = Math.round(performance.now() - started);
      }
    }
    throw new AppError("UPSTREAM_REDIRECT", "The provider redirected too many times.", 502);
  }

  #once(url: URL, request: EgressRequest, signal: AbortSignal, routed: boolean): Promise<EgressResponse> {
    const isTest = routed || (this.#options.testOrigins?.includes(url.origin) ?? false);
    const resolveHost = this.#options.resolve ?? systemResolver;
    return new Promise((resolve, reject) => {
      const client = url.protocol === "http:" ? http : https;
      const outgoing = client.request(url, {
        method: request.method ?? "GET",
        headers: { "user-agent": "dexpose", ...request.headers, ...(request.body === undefined ? {} : { "content-length": String(Buffer.byteLength(request.body)) }) },
        signal,
        agent: false,
        // The checked addresses are the ones the socket uses. There is no second lookup.
        ...(isTest ? {} : {
          lookup: (hostname, options, callback) => {
            resolveHost(hostname).then((addresses) => {
              if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) {
                throw new AppError("EGRESS_BLOCKED", "Blocked a host that resolves to a private or reserved address.", 403);
              }
              if (options.all) callback(null, addresses);
              else callback(null, addresses[0]!.address, addresses[0]!.family);
            }).catch((error: NodeJS.ErrnoException) => callback(error, "", 4));
          },
        }),
      }, (incoming) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const tooLarge = () => {
          reject(new AppError("UPSTREAM_TOO_LARGE", "The provider's response is larger than the allowed size.", 502));
          incoming.destroy();
        };
        if (Number(incoming.headers["content-length"] ?? 0) > request.maxBytes) { tooLarge(); return; }
        incoming.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > request.maxBytes) tooLarge(); else chunks.push(chunk);
        });
        incoming.on("error", reject);
        incoming.on("aborted", () => reject(new Error("aborted")));
        incoming.on("end", () => {
          const headers: Record<string, string> = {};
          for (const [key, value] of Object.entries(incoming.headers)) headers[key] = Array.isArray(value) ? value.join(", ") : value ?? "";
          resolve({ status: incoming.statusCode ?? 0, headers, body: new Uint8Array(Buffer.concat(chunks)), url: url.href });
        });
      });
      outgoing.on("error", reject);
      outgoing.end(request.body);
    });
  }
}
