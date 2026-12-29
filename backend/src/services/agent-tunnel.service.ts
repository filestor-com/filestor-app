// Tunnel enable/disable/signing. All `agent` column access delegates to
// AgentRepositoryPort (M3 — the repository is the sole writer of
// tunnel_hostname/tunnel_key). mintUrl stays pure.
import { AUDIT_ACTIONS } from "./audit.service";
import { DomainError, NotFoundError, ValidationError } from "./errors";
import type { RequestContext } from "./request-context";
import type { AgentRepositoryPort, AgentTunnelPort } from "./agent-ports";

const TUNNEL_KEY_BYTES = 32;
const DEFAULT_URL_TTL_SECONDS = 300;

export type AgentTunnelHostnameErrorCode = "TUNNEL_HOSTNAME_REQUIRED" | "TUNNEL_HOSTNAME_INVALID";

/** A missing or malformed tunnel hostname. Enrollment requires one
 *  (docs/design/agent-tunnel-mandatory.md), so the code tells a client
 *  which half of the requirement it failed. */
export class AgentTunnelHostnameError extends ValidationError {
  constructor(readonly code: AgentTunnelHostnameErrorCode) {
    super(code === "TUNNEL_HOSTNAME_REQUIRED"
      ? "Tunnel hostname is required"
      : "Tunnel hostname must be a valid DNS name like agent-1.example.com");
  }
}

// RFC 1123-ish labels of letters/digits/hyphens separated by dots, at least
// two labels. The last label must contain a letter: no TLD is all digits, so
// this also refuses raw IPv4 addresses.
const TUNNEL_HOSTNAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const MAX_HOSTNAME_LENGTH = 253;

/** Trims a scheme and trailing slashes, then checks the DNS-name shape.
 *  Throws AgentTunnelHostnameError; returns the hostname to store. */
export function normalizeTunnelHostname(raw: string | undefined): string {
  const host = (raw ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (!host) throw new AgentTunnelHostnameError("TUNNEL_HOSTNAME_REQUIRED");
  if (host.length > MAX_HOSTNAME_LENGTH || !TUNNEL_HOSTNAME.test(host)) {
    throw new AgentTunnelHostnameError("TUNNEL_HOSTNAME_INVALID");
  }
  return host;
}

function randomKey(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Buffer.from(buf).toString("base64url");
}

/**
 * HMAC-SHA256 over `data` keyed by `key`. Used to sign download URLs.
 * Returns base64url-encoded signature (URL-safe, no padding).
 */
async function hmacSha256(key: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(data));
  return Buffer.from(sig).toString("base64url");
}

function base64url(value: string): string {
  return Buffer.from(value, "utf-8").toString("base64url");
}

interface SignedUrlInput {
  agentId: string;
  tunnelHostname: string;
  tunnelKey: string;
  /** Canonical absolute path of the root the download was authorized
   *  against; the agent confines the read to it (SEC-14). */
  rootPath: string;
  /** Absolute path of the file on the agent's host, inside `rootPath`. */
  filePath: string;
  ttlSeconds?: number;
}

export type TunnelAction = "enable" | "rotate" | "disable";

/**
 * Backend-only service that pairs with the agent's local HTTP server
 * (started by `filestor-agent configure-tunnel`). When an agent has a
 * `tunnel_hostname` + `tunnel_key` configured, `/api/files/content` issues
 * a 302 to a presigned URL minted here — the browser pulls bytes directly
 * from Cloudflare Tunnel rather than proxying through Filestor. Saves the
 * Filestor backend's egress (significant on metered hosts).
 */
export class AgentTunnelService implements AgentTunnelPort {
  constructor(private repo: AgentRepositoryPort) {}

  /** AgentTunnelPort: the normalized hostname plus a fresh signing key,
   *  not yet persisted. */
  issueCredentials(tunnelHostname: string): { tunnelHostname: string; tunnelKey: string } {
    return { tunnelHostname: normalizeTunnelHostname(tunnelHostname), tunnelKey: randomKey(TUNNEL_KEY_BYTES) };
  }

  /**
   * Generate a fresh signing key and persist it alongside the tunnel
   * hostname. Returns the plaintext key so the admin can paste it into
   * `filestor-agent configure-tunnel --key …`. Idempotent in the sense
   * that calling it again rotates the key.
   */
  async enable(agentId: string, organizationId: string, tunnelHostname: string): Promise<{ tunnelKey: string }> {
    const { tunnelHostname: trimmedHost, tunnelKey } = this.issueCredentials(tunnelHostname);
    // tunnelKey is an encryptedText column — the customType encrypts on
    // insert/update. The plaintext is returned to the caller exactly once
    // so the operator can paste it into `filestor-agent configure-tunnel
    // --key …` on the host.
    const ok = await this.repo.setTunnelCredentials(agentId, organizationId, trimmedHost, tunnelKey);
    if (!ok) throw new Error("Agent not found in this organization");
    return { tunnelKey };
  }

  /** Clear the tunnel hostname AND key — disables the direct-download path.
   *  The tunnel is mandatory at enrollment; this is the audited emergency
   *  fallback (docs/design/agent-tunnel-mandatory.md): downloads then
   *  stream over the agent WebSocket through the backend. */
  async disable(agentId: string, organizationId: string): Promise<void> {
    const ok = await this.repo.clearTunnelCredentials(agentId, organizationId);
    if (!ok) throw new Error("Agent not found in this organization");
  }

  /** Route-facing use-case for PUT /api/agents/:id/tunnel: 404 on a
   *  missing agent, then enable/rotate/disable with audit. */
  async setTunnel(
    ctx: RequestContext,
    agentId: string,
    action: TunnelAction,
    hostname?: string,
  ): Promise<{ tunnelKey?: string }> {
    const agent = await this.repo.findById(agentId, ctx.organizationId);
    if (!agent) throw new NotFoundError("Agent not found");
    try {
      if (action === "disable") {
        await this.disable(agentId, ctx.organizationId);
        void ctx.audit({
          action: AUDIT_ACTIONS.AgentTunnelDisable,
          targetType: "agent",
          targetId: agentId,
        });
        return {};
      }
      // Both "enable" and "rotate" generate a fresh signing key. The
      // plaintext key is returned exactly once — the admin must paste
      // it into `filestor-agent configure-tunnel --key …` on the host.
      // A missing or blank hostname answers TUNNEL_HOSTNAME_REQUIRED.
      const { tunnelKey } = await this.enable(agentId, ctx.organizationId, hostname ?? "");
      void ctx.audit({
        action: AUDIT_ACTIONS.AgentTunnelEnable,
        targetType: "agent",
        targetId: agentId,
        metadata: { hostname, action },
      });
      return { tunnelKey };
    } catch (e) {
      if (e instanceof DomainError) throw e;
      throw new ValidationError((e as Error).message);
    }
  }

  /**
   * Mint a 5-minute HMAC-signed URL pointing at the agent's HTTP server.
   * `rootPath` is the authorized root and `filePath` the file inside it,
   * both absolute paths on the agent's host (decoded from the agent://
   * scheme by the caller). Both are covered by the signature. Returns null
   * if the agent doesn't have a tunnel configured — callers fall back to
   * the WS proxy.
   */
  async signDownloadUrl(
    agentId: string,
    organizationId: string,
    rootPath: string,
    filePath: string,
    ttlSeconds = DEFAULT_URL_TTL_SECONDS,
  ): Promise<string | null> {
    const row = await this.repo.findById(agentId, organizationId);
    if (!row || !row.tunnelHostname || !row.tunnelKey) return null;
    if (row.revokedAt) return null;

    // row.tunnelKey is auto-decrypted by the encryptedText customType.
    return this.mintUrl({
      agentId,
      tunnelHostname: row.tunnelHostname,
      tunnelKey: row.tunnelKey,
      rootPath,
      filePath,
      ttlSeconds,
    });
  }

  // Pure URL-construction helper (separated so tests can drive it without
  // a DB fixture).
  async mintUrl(input: SignedUrlInput): Promise<string> {
    const expiresAt = Date.now() + (input.ttlSeconds ?? DEFAULT_URL_TTL_SECONDS) * 1000;
    const payload = {
      root: input.rootPath,
      path: input.filePath,
      expiresAt,
      agentId: input.agentId,
    };
    const token = base64url(JSON.stringify(payload));
    const sig = await hmacSha256(input.tunnelKey, token);
    const params = new URLSearchParams({ token, sig });
    return `https://${input.tunnelHostname}/dl?${params.toString()}`;
  }
}
