import type { Agent } from "node:https";

/**
 * Outbound HTTPS to tenant-supplied object-storage endpoints (S3-compatible
 * and R2 roots). Root admins choose the endpoint hostname, and its DNS may be
 * attacker-run, so every connection must be dialed only to an address that
 * was proven public at dial time, not merely at root-create time
 * (docs/design/security-object-storage-egress.md).
 *
 * Implemented by `PublicHttpsEgress` (security/public-egress.ts), constructed
 * once at the composition root and injected into `R2StorageService`.
 */
export interface ObjectStorageEgressPort {
  /** Agent for the AWS SDK's `requestHandler: { httpsAgent }`. Every socket
   *  it opens is dialed to a validated public address. */
  readonly httpsAgent: Agent;
  /** One HTTPS request through the same agent. Never follows redirects. */
  request(url: string, init: EgressRequestInit): Promise<EgressResponse>;
}

export interface EgressRequestInit {
  method: string;
  headers: Record<string, string>;
  /** Wall-clock cap covering DNS, connect, TLS and response headers. */
  timeoutMs: number;
}

export interface EgressResponse {
  status: number;
  /** Case-insensitive response header lookup; null when absent. */
  header(name: string): string | null;
}
