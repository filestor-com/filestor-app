/**
 * Pinned-DNS HTTPS egress for tenant-supplied object-storage endpoints
 * (SSRF / DNS-rebinding containment; docs/design/security-object-storage-egress.md).
 *
 * The endpoint hostname of an S3-compatible or R2 root is admin-supplied and
 * its authoritative nameserver may be attacker-run. Validating the name once
 * at root creation, or re-resolving it just before a request, leaves a window:
 * the HTTP client does its own lookup and can get a different (private) answer.
 * This class removes that window by making the validation part of the dial:
 *
 * - the `https.Agent`'s `lookup` resolves the hostname exactly once per
 *   connection, fails closed unless EVERY answer is a public address, and hands
 *   only those validated addresses to the socket — there is no second lookup;
 * - `createConnection` rejects IP-literal hosts in disallowed space, because
 *   Node/Bun skip `lookup` entirely for literals;
 * - TLS still verifies the certificate against the URL's hostname (SNI and
 *   `checkServerIdentity` use the hostname, never the pinned IP).
 *
 * Both object-storage paths share one agent: the AWS SDK clients
 * (`requestHandler: { httpsAgent }`) and the CORS preflight probe
 * (`request`). Verified on Bun 1.4.2: the SDK's NodeHttpHandler uses the
 * agent, Bun honors `lookup` (called with `{ all: true }`), and a rejecting
 * lookup aborts the connection before any bytes are sent.
 *
 * Constructed only at the composition root (backend/src/index.ts);
 * scripts/check-layer-imports.mjs enforces that.
 */
import https from "node:https";
import net from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import type { EgressRequestInit, EgressResponse, ObjectStorageEgressPort } from "../services/object-storage-ports";
import { isDisallowedHost } from "./network";

export type EgressResolver = (hostname: string) => Promise<LookupAddress[]>;

export interface PublicHttpsEgressOptions {
  /** DNS resolver; defaults to the system resolver (`dns.lookup`, all answers). */
  resolve?: EgressResolver;
  /** Cap on each DNS lookup. Exceeding it BLOCKS the connection. */
  lookupTimeoutMs?: number;
  /** Extra agent options (tests pass a private `ca`). `lookup` cannot be overridden. */
  agentOptions?: https.AgentOptions;
  /** Address policy; defaults to "not disallowed". Tests substitute one so a
   *  loopback server can play the public endpoint. */
  isAllowedAddress?: (address: string) => boolean;
}

/** Thrown (via the socket error) when a destination is not provably public. */
export class EgressBlockedError extends Error {
  readonly code = "EGRESS_BLOCKED";
  constructor(message: string) {
    super(message);
    this.name = "EgressBlockedError";
  }
}

/** Short on purpose — a slow or blackholed resolver costs a failed request,
 *  never a skipped check. Matches the previous pre-flight check's bound. */
const DEFAULT_LOOKUP_TIMEOUT_MS = 2_000;

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

export class PublicHttpsEgress implements ObjectStorageEgressPort {
  readonly httpsAgent: https.Agent;
  private readonly resolve: EgressResolver;
  private readonly lookupTimeoutMs: number;
  private readonly isAllowedAddress: (address: string) => boolean;

  constructor(options: PublicHttpsEgressOptions = {}) {
    this.resolve = options.resolve ?? ((hostname) => dnsLookup(hostname, { all: true }));
    this.lookupTimeoutMs = options.lookupTimeoutMs ?? DEFAULT_LOOKUP_TIMEOUT_MS;
    this.isAllowedAddress = options.isAllowedAddress ?? ((address) => !isDisallowedHost(address));
    const egress = this;
    // A subclass rather than an options-only agent: `createConnection` is the
    // one hook that sees IP-literal hosts, which never reach `lookup`.
    class PinnedAgent extends https.Agent {
      createConnection(connOptions: any, callback?: any): any {
        const host = String(connOptions?.host ?? "").replace(/^\[/, "").replace(/]$/, "");
        if (net.isIP(host) && !egress.isAllowedAddress(host)) {
          const err = new EgressBlockedError(`Refusing to connect to non-public address ${host}`);
          if (typeof callback === "function") {
            callback(err);
            return undefined;
          }
          throw err;
        }
        return (super.createConnection as (o: unknown, cb?: unknown) => unknown)(connOptions, callback);
      }
    }
    this.httpsAgent = new PinnedAgent({
      // Mirrors the AWS SDK's default agent so pooling behavior is unchanged.
      keepAlive: true,
      maxSockets: 50,
      ...options.agentOptions,
      lookup: this.lookup,
    });
  }

  /**
   * Resolve `hostname` once and return its answers only if every one is
   * allowed. Fails closed: an error, a timeout, or an empty answer set is
   * "not proven public". Rejecting when ANY answer is private (rather than
   * dropping just that answer) is deliberate — a name mixing public and
   * private answers is either misconfigured or an attack.
   */
  async resolvePublic(hostname: string): Promise<LookupAddress[]> {
    const bare = hostname.replace(/^\[/, "").replace(/]$/, "");
    if (net.isIP(bare)) {
      if (!this.isAllowedAddress(bare)) throw new EgressBlockedError(`Refusing to connect to non-public address ${bare}`);
      return [{ address: bare, family: net.isIP(bare) }];
    }
    if (isDisallowedHost(bare)) throw new EgressBlockedError(`Refusing to connect to disallowed host ${bare}`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let answers: LookupAddress[] | null;
    try {
      answers = await Promise.race([
        this.resolve(bare),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), this.lookupTimeoutMs);
          (timer as { unref?: () => void }).unref?.();
        }),
      ]);
    } catch (err) {
      throw new EgressBlockedError(`DNS lookup failed for ${bare}: ${(err as Error)?.message ?? String(err)}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (answers === null) throw new EgressBlockedError(`DNS lookup timed out for ${bare}`);
    if (answers.length === 0) throw new EgressBlockedError(`DNS lookup returned no addresses for ${bare}`);
    const blocked = answers.find((a) => !this.isAllowedAddress(a.address));
    if (blocked) throw new EgressBlockedError(`${bare} resolves to non-public address ${blocked.address}`);
    return answers.map((a) => ({ address: a.address, family: a.family || net.isIP(a.address) }));
  }

  /** `net` lookup hook. Arrow function: the agent calls it unbound. */
  private readonly lookup = (hostname: string, options: unknown, callback?: LookupCallback): void => {
    let opts = options as { all?: boolean; family?: number } | number | undefined;
    let cb = callback;
    if (typeof options === "function") {
      cb = options as LookupCallback;
      opts = undefined;
    }
    const wantAll = typeof opts === "object" && opts !== null && opts.all === true;
    const family = typeof opts === "number" ? opts : typeof opts === "object" && opts !== null ? opts.family : undefined;
    this.resolvePublic(hostname).then(
      (answers) => {
        const usable = family === 4 || family === 6 ? answers.filter((a) => a.family === family) : answers;
        if (usable.length === 0) {
          cb!(new EgressBlockedError(`No IPv${family} address for ${hostname}`), wantAll ? [] : "", family);
          return;
        }
        if (wantAll) cb!(null, usable);
        else cb!(null, usable[0].address, usable[0].family);
      },
      (err: NodeJS.ErrnoException) => cb!(err, wantAll ? [] : ""),
    );
  };

  request(url: string, init: EgressRequestInit): Promise<EgressResponse> {
    return new Promise((resolve, reject) => {
      const target = new URL(url);
      if (target.protocol !== "https:") {
        reject(new EgressBlockedError("Only https destinations are allowed"));
        return;
      }
      const req = https.request(target, {
        agent: this.httpsAgent,
        method: init.method,
        headers: init.headers,
        // Redirects are never followed: node:https doesn't, and the caller
        // gets the 3xx status — a Location header is a second, unvalidated
        // destination.
        signal: AbortSignal.timeout(init.timeoutMs),
      }, (res) => {
        // Only status + headers are needed; drain and discard the body.
        res.resume();
        const headers = res.headers;
        resolve({
          status: res.statusCode ?? 0,
          header(name: string): string | null {
            const value = headers[name.toLowerCase()];
            if (value === undefined) return null;
            return Array.isArray(value) ? value.join(", ") : String(value);
          },
        });
      });
      req.on("error", reject);
      req.end();
    });
  }
}
