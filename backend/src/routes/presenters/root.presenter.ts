// RootPresenter — maps roots-slice domain objects to response DTOs.
// Never exposes credential fields (r2SecretAccessKey AND r2AccessKeyId —
// GET /api/roots is reachable by every org member and neither half of
// the credential pair belongs in that payload or in frontend state).
import type { StorageRoot } from "@filestor/shared/contracts";
import type { CreateRootInput, Root } from "../../types";
import type { CorsCheckResult, VersioningCheckResult, VersioningUpdateResult } from "../../services/root.service";

export function toPublicRoot(root: Root): StorageRoot {
  const { r2SecretAccessKey: _secret, r2AccessKeyId: _keyId, ...publicRoot } = root;
  return publicRoot;
}

/** Body shape of POST /api/roots — a flat DTO the provider switch maps
 *  onto the CreateRootInput union. Unknown optional fields arrive as
 *  undefined and default to "" the same way the route used to. */
export interface RootCreateBody {
  name: string;
  provider: "r2" | "s3" | "agent";
  bucket?: string;
  endpoint?: string;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  prefix?: string;
  agentId?: string;
  agentRootPath?: string;
}

export function createRootInputFromDto(body: RootCreateBody): { name: string; input: CreateRootInput } {
  if (body.provider === "r2") {
    return {
      name: body.name,
      input: {
        provider: "r2",
        bucket: body.bucket ?? "",
        endpoint: body.endpoint ?? "",
        accessKeyId: body.accessKeyId ?? "",
        secretAccessKey: body.secretAccessKey ?? "",
        prefix: body.prefix,
      },
    };
  }
  if (body.provider === "s3") {
    return {
      name: body.name,
      input: {
        provider: "s3",
        bucket: body.bucket ?? "",
        region: body.region ?? "",
        accessKeyId: body.accessKeyId ?? "",
        secretAccessKey: body.secretAccessKey ?? "",
        endpoint: body.endpoint,
        prefix: body.prefix,
      },
    };
  }
  return {
    name: body.name,
    input: {
      provider: "agent",
      agentId: body.agentId ?? "",
      agentRootPath: body.agentRootPath ?? "",
    },
  };
}

const GENERIC_STORAGE_ERROR = "Storage root operation failed. Check the root settings and credentials.";

/** Versioning read result → {status, body}. The unsupported/disabled
 *  shapes are 200s by design — the UI renders the toggle state from
 *  them rather than treating them as errors. */
export function versioningCheckToResponse(result: VersioningCheckResult): { status: number; body: unknown } {
  switch (result.kind) {
    case "unsupported-provider":
      return { status: 200, body: { supported: false, status: "Disabled" } };
    case "status":
      return { status: 200, body: { supported: true, status: result.status } };
    case "disabled":
      return { status: 200, body: { supported: false, status: "Disabled", reason: result.reason } };
    case "failure":
      return { status: 400, body: { error: GENERIC_STORAGE_ERROR } };
  }
}

/** Versioning write result → {status, body}. The provider's 501 maps
 *  through verbatim (message + code tell the admin where to enable
 *  versioning manually). */
export function versioningUpdateToResponse(result: VersioningUpdateResult): { status: number; body: unknown } {
  switch (result.kind) {
    case "ok":
      return { status: 200, body: { ok: true, status: result.enabled ? "Enabled" : "Suspended" } };
    case "unsupported":
      return { status: 501, body: { error: result.message, code: result.code } };
    case "failure":
      return { status: 400, body: { error: GENERIC_STORAGE_ERROR } };
  }
}

/** CORS diagnostic result → response body (all 200s — the wire shape
 *  carries the outcome). */
export function corsCheckToBody(result: CorsCheckResult, expectedOrigin: string): unknown {
  switch (result.kind) {
    case "unsupported":
      return { supported: false, expectedOrigin };
    case "bucket": {
      const { rules, check } = result;
      return {
        supported: true,
        configured: check.configured,
        matchesAppOrigin: check.matches,
        expectedOrigin,
        configuredOrigins: Array.from(
          new Set((rules ?? []).flatMap((r) => r.AllowedOrigins ?? [])),
        ),
        matchedRuleId: check.matchedRule?.ID ?? null,
        source: "bucket",
      };
    }
    case "bucket-error":
      return {
        supported: true,
        configured: false,
        matchesAppOrigin: false,
        expectedOrigin,
        configuredOrigins: [] as string[],
        matchedRuleId: null,
        source: "bucket",
        reason: "Unable to inspect bucket CORS configuration",
      };
    case "object": {
      const { probe } = result;
      if (!probe.reachable) {
        return {
          supported: true,
          configured: false,
          matchesAppOrigin: false,
          expectedOrigin,
          configuredOrigins: [] as string[],
          matchedRuleId: null,
          source: "object",
          reason: "API token can't read bucket CORS and the object-level preflight didn't reach the bucket.",
        };
      }
      return {
        supported: true,
        // Browser CORS is binary at the object level — we either got an
        // allow-origin back or we didn't.
        configured: probe.allowOriginHeader !== null,
        matchesAppOrigin: probe.matchesAppOrigin,
        expectedOrigin,
        configuredOrigins: probe.allowOriginHeader ? [probe.allowOriginHeader] : [],
        matchedRuleId: null,
        source: "object",
        // Only set `reason` when the answer is negative — a successful
        // object probe reads as a clean "OK" so the chip flips green.
        reason: probe.matchesAppOrigin
          ? undefined
          : "Object-level preflight didn't return a matching Access-Control-Allow-Origin. Token also can't read bucket CORS to check rule contents.",
      };
    }
  }
}
