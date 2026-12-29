import {
  CUSTOM_DOMAIN_DEADLINES,
  customHostnameAdoptable,
} from "../utils/custom-hostname-lifecycle";
import type {
  CustomHostnameObjectPort,
  CustomHostnameZonePort,
  ProviderCallOptions,
} from "./custom-hostname-ports";

export type CustomHostnameState = {
  id: string;
  hostname: string;
  status: string | null;
  sslStatus: string | null;
  ownershipVerificationName: string | null;
  ownershipVerificationValue: string | null;
  verificationErrors: string[];
  sslValidationErrors: string[];
  /** Cloudflare's optional `created_at`, raw (validated by the consumer). */
  createdAt?: string | null;
  /** Cloudflare's optional `custom_metadata`; null when the response had none. */
  customMetadata?: Record<string, unknown> | null;
};

/** The provisioning surface PublishService uses. Deletion is not part of it:
 *  only CustomHostnameReleaseService deletes, through the guarded delete
 *  (docs/design/publishing-custom-hostname-reconciliation.md section 5). */
export interface CustomHostnameProvider {
  readonly cnameTarget: string | null;
  provisionOrRefresh(input: {
    hostname: string;
    existingHostnameId?: string | null;
    userId?: string | null;
  }): Promise<CustomHostnameState>;
}

type CloudflareApiEnvelope<T> = {
  success?: boolean;
  result?: T;
  errors?: Array<{ message?: string; code?: number }>;
  messages?: Array<{ message?: string; code?: number }>;
};

type CloudflareCustomHostname = {
  id?: string;
  hostname?: string;
  status?: string | null;
  created_at?: string | null;
  custom_metadata?: Record<string, unknown> | null;
  verification_errors?: string[] | null;
  ownership_verification?: {
    name?: string | null;
    value?: string | null;
  } | null;
  ssl?: {
    status?: string | null;
    validation_errors?: Array<{ message?: string | null }> | null;
  } | null;
};

export class CloudflareCustomHostnameError extends Error {
  constructor(message: string, readonly status?: number, readonly timedOut = false) {
    super(message);
  }
}

/** The object provisionOrRefresh found has a lifecycle Filestor may not store
 *  (section 5, rule 4: missing, unrecognized or teardown status). `source`
 *  tells refresh whether the profile's own stored ID was refused. */
export class CustomHostnameLifecycleRefusedError extends Error {
  constructor(
    readonly hostnameId: string,
    readonly source: "stored" | "created" | "adopted",
    readonly status: string | null,
    readonly sslStatus: string | null,
  ) {
    super("Custom hostname is not in an adoptable lifecycle state");
  }
}

/** A provider read or delete answered 404. */
export function isCustomHostnameNotFound(err: unknown): boolean {
  return err instanceof CloudflareCustomHostnameError && err.status === 404;
}

export class CloudflareCustomHostnameService implements CustomHostnameProvider, CustomHostnameObjectPort, CustomHostnameZonePort {
  readonly cnameTarget: string;
  readonly target: { apiBaseUrl: string; zoneId: string };
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly requestTimeoutMs: number;

  constructor(private readonly opts: {
    zoneId: string;
    apiToken: string;
    cnameTarget: string;
    customOriginServer?: string | null;
    customOriginSni?: string | null;
    apiBaseUrl?: string;
    fetchImpl?: typeof fetch;
    /** Per-request upper bound (decision R9: 10 s). */
    requestTimeoutMs?: number;
  }) {
    this.cnameTarget = opts.cnameTarget;
    this.apiBaseUrl = (opts.apiBaseUrl ?? "https://api.cloudflare.com/client/v4").replace(/\/$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? CUSTOM_DOMAIN_DEADLINES.providerCallMs;
    this.target = Object.freeze({ apiBaseUrl: this.apiBaseUrl, zoneId: opts.zoneId });
  }

  /** Returns the stored, created or adopted object, but only when its
   *  lifecycle is adoptable (section 5, rule 4). Adoption never patches the
   *  adopted object's metadata (decision R14). */
  async provisionOrRefresh(input: {
    hostname: string;
    existingHostnameId?: string | null;
    userId?: string | null;
  }): Promise<CustomHostnameState> {
    if (input.existingHostnameId) {
      try {
        const current = await this.get(input.existingHostnameId);
        if (current.hostname === input.hostname) return requireAdoptable(current, "stored");
      } catch (err) {
        if (!isCustomHostnameNotFound(err)) throw err;
      }
    }

    try {
      return requireAdoptable(await this.create(input.hostname, input.userId ?? null), "created");
    } catch (err) {
      if (!isAlreadyExistsError(err)) throw err;
      const existing = await this.findByHostname(input.hostname);
      if (existing) return requireAdoptable(existing, "adopted");
      throw err;
    }
  }

  async get(hostnameId: string, options: ProviderCallOptions = {}): Promise<CustomHostnameState> {
    const result = await this.request<CloudflareCustomHostname>(
      `/zones/${this.opts.zoneId}/custom_hostnames/${encodeURIComponent(hostnameId)}`,
      {},
      options,
    );
    return normalizeCustomHostname(result);
  }

  async delete(hostnameId: string, options: ProviderCallOptions = {}): Promise<void> {
    await this.request<{ id?: string }>(`/zones/${this.opts.zoneId}/custom_hostnames/${encodeURIComponent(hostnameId)}`, {
      method: "DELETE",
    }, options);
  }

  /** One page of the zone's custom hostnames, in Cloudflare's default
   *  (unspecified) order. */
  async list(page: number, perPage: number, options: ProviderCallOptions = {}): Promise<CustomHostnameState[]> {
    const params = new URLSearchParams({ page: String(page), per_page: String(perPage) });
    const result = await this.request<CloudflareCustomHostname[]>(
      `/zones/${this.opts.zoneId}/custom_hostnames?${params.toString()}`,
      {},
      options,
    );
    if (!Array.isArray(result)) throw new CloudflareCustomHostnameError("Cloudflare custom hostname list was not an array");
    return result.map(normalizeCustomHostname);
  }

  /** Zone Details: `account.id` is optional in Cloudflare's schema; an absent
   *  or empty one is reported as null. */
  async zone(options: ProviderCallOptions = {}): Promise<{ accountId: string | null }> {
    const result = await this.request<{ account?: { id?: unknown } | null }>(`/zones/${this.opts.zoneId}`, {}, options);
    const accountId = result?.account?.id;
    return { accountId: typeof accountId === "string" && accountId.length > 0 ? accountId : null };
  }

  private async create(hostname: string, userId: string | null): Promise<CustomHostnameState> {
    const body: Record<string, unknown> = {
      hostname,
      ssl: {
        method: "http",
        type: "dv",
        settings: {
          min_tls_version: "1.2",
        },
      },
      // The ownership marker (section 4), on create only.
      custom_metadata: userId
        ? { filestor_user_id: userId, filestor_managed: "v1" }
        : { filestor_managed: "v1" },
    };
    if (this.opts.customOriginServer) body.custom_origin_server = this.opts.customOriginServer;
    if (this.opts.customOriginSni) body.custom_origin_sni = this.opts.customOriginSni;

    const result = await this.request<CloudflareCustomHostname>(`/zones/${this.opts.zoneId}/custom_hostnames`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return normalizeCustomHostname(result);
  }

  private async findByHostname(hostname: string): Promise<CustomHostnameState | null> {
    const params = new URLSearchParams({ hostname });
    const result = await this.request<CloudflareCustomHostname[]>(
      `/zones/${this.opts.zoneId}/custom_hostnames?${params.toString()}`,
    );
    const match = result.find((item) => item.hostname === hostname);
    return match ? normalizeCustomHostname(match) : null;
  }

  /** Every request is bounded by `min(requestTimeoutMs, options.timeoutMs)`
   *  and by the caller's signal, including the body read. */
  private async request<T>(path: string, init: RequestInit = {}, options: ProviderCallOptions = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${this.opts.apiToken}`);
    const timeoutMs = Math.max(1, Math.min(this.requestTimeoutMs, options.timeoutMs ?? this.requestTimeoutMs));
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    let res: Response;
    let payload: CloudflareApiEnvelope<T> | null;
    try {
      res = await this.fetchImpl(`${this.apiBaseUrl}${path}`, { ...init, headers, signal });
      payload = await res.json().catch((err: unknown) => {
        if (signal.aborted) throw err;
        return null;
      }) as CloudflareApiEnvelope<T> | null;
    } catch (err) {
      if (signal.aborted) throw new CloudflareCustomHostnameError("Cloudflare custom hostname request timed out", undefined, true);
      throw new CloudflareCustomHostnameError(err instanceof Error && err.message ? err.message : "Cloudflare custom hostname request failed");
    }
    if (!res.ok || !payload?.success) {
      throw new CloudflareCustomHostnameError(errorMessage(payload, res.statusText), res.status);
    }
    if (payload.result === undefined) {
      throw new CloudflareCustomHostnameError("Cloudflare custom hostname response did not include a result", res.status);
    }
    return payload.result;
  }
}

export function createCloudflareCustomHostnameServiceFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): CloudflareCustomHostnameService | null {
  const zoneId = env.CLOUDFLARE_SAAS_ZONE_ID?.trim();
  const apiToken = nonEmptyEnv(env.CLOUDFLARE_SAAS_API_TOKEN) ?? nonEmptyEnv(env.CLOUDFLARE_API_TOKEN);
  const cnameTarget = env.CLOUDFLARE_SAAS_CNAME_TARGET?.trim();
  if (!zoneId || !apiToken || !cnameTarget) return null;
  return new CloudflareCustomHostnameService({
    zoneId,
    apiToken,
    cnameTarget,
    customOriginServer: env.CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER?.trim() || null,
    customOriginSni: env.CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SNI?.trim() || null,
    apiBaseUrl: env.CLOUDFLARE_API_BASE_URL?.trim() || undefined,
  });
}

function requireAdoptable(state: CustomHostnameState, source: "stored" | "created" | "adopted"): CustomHostnameState {
  if (!customHostnameAdoptable(state)) {
    throw new CustomHostnameLifecycleRefusedError(state.id, source, state.status, state.sslStatus);
  }
  return state;
}

function normalizeCustomHostname(input: CloudflareCustomHostname): CustomHostnameState {
  if (!input.id || !input.hostname) {
    throw new CloudflareCustomHostnameError("Cloudflare custom hostname response was missing id or hostname");
  }
  const metadata = input.custom_metadata;
  return {
    id: input.id,
    hostname: input.hostname,
    status: input.status ?? null,
    sslStatus: input.ssl?.status ?? null,
    ownershipVerificationName: input.ownership_verification?.name ?? null,
    ownershipVerificationValue: input.ownership_verification?.value ?? null,
    verificationErrors: input.verification_errors ?? [],
    sslValidationErrors: (input.ssl?.validation_errors ?? [])
      .map((err) => err.message ?? "")
      .filter(Boolean),
    createdAt: typeof input.created_at === "string" ? input.created_at : null,
    customMetadata: metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : null,
  };
}

function nonEmptyEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

function errorMessage(payload: CloudflareApiEnvelope<unknown> | null, fallback: string): string {
  const messages = [...(payload?.errors ?? []), ...(payload?.messages ?? [])]
    .map((entry) => entry.message)
    .filter(Boolean);
  return messages.length > 0 ? messages.join("; ") : fallback || "Cloudflare custom hostname request failed";
}

function isAlreadyExistsError(err: unknown): boolean {
  return err instanceof CloudflareCustomHostnameError && /already exists|existing custom hostname/i.test(err.message);
}
