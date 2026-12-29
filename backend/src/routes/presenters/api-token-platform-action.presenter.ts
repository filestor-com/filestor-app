/** K/1b platform approval displays (docs/design/api-token-platform-authority.md
 *  §6.2–§6.3, decisions 7, 9, 10, 20, 21, 26, 30 and 32). Pure projections:
 *  every member below `release`, `artifact`, `notes`, `target.id` and
 *  `retentionDays.requested` comes from the validated, projected input; every
 *  catalog, target-metadata and `from` member comes ONLY from the fingerprinted
 *  pre-state keys (J/4.6's one-snapshot rule), so it describes exactly the
 *  state the handler's compare-and-set enforces at execution; and only
 *  `atRequestTime` reads the unbound display facts, behind the observed-value
 *  guard. Every string is bounded (keyed truncation mark, object-level
 *  `truncated: true`), so the display stays within the 2 KiB CHECK for any
 *  input or legacy row; no field of an accepted input is ever truncated. */
import { compareSemver, semverOrderingIsExact } from "@filestor/shared/semver";
import type {
  ApiTokenActionCanonicalInput, ApiTokenActionDisplayFacts, ApiTokenPlatformActionOperation,
} from "../../services/api-token-action-proof-ports";
import { isPlatformRetentionFacts } from "../../utils/platform-action-kinds";
import {
  effectiveReleaseChannel, parseReleaseUrl, releaseIdError, releaseInputError, utf8Bytes, type AgentReleaseInputFields,
} from "../../utils/agent-release-input";
import { parseReleasePreState } from "../../utils/agent-release-prestate";
import {
  acceptedRetentionDays, boundedRetentionValue, effectiveRetentionDays, parseRetentionPreState,
} from "../../utils/platform-audit-values";
import { boundActionDisplayText, type ActionDisplayMark } from "./api-token-action-proof.presenter";

/** Field budgets in canonical-JSON bytes, quotes included (§6.2 table). The
 *  notes preview is 96 bytes plus the 27-byte keyed mark. Catalog references
 *  (`previousNewest`, `hashReuse` examples, `newestAfterRemoval`) use the
 *  38-byte release-ID budget, which holds every service-generated UUID; the
 *  delete target's own ID uses decision 21's 96. */
export const PLATFORM_DISPLAY_FIELD_BYTES = Object.freeze({
  version: 66, channel: 130, os: 32, arch: 32, sha256: 66, signature: 90, host: 258, url: 514, notes: 125, releaseId: 38, targetId: 96,
});
type Field = keyof typeof PLATFORM_DISPLAY_FIELD_BYTES;
/** Two `{id, version}` hash-reuse examples at most, plus the total count. */
export const PLATFORM_HASH_REUSE_EXAMPLES = 2;
/** The fixed redirect statement of decision 30: true on every agent. */
export const PLATFORM_RELEASE_REDIRECTS = "fleet-mixed";

const encoder = new TextEncoder();
const encodedLength = (value: string) => encoder.encode(JSON.stringify(value)).length;
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** A bounded-string builder for one display object: it records whether any
 *  of its fields was cut, so the object gains `truncated: true`. */
function bounded(mark: ActionDisplayMark) {
  let truncated = false;
  const text = (value: string, field: Field | number) => {
    const out = boundActionDisplayText(value, typeof field === "number" ? field : PLATFORM_DISPLAY_FIELD_BYTES[field], mark);
    if (out !== value) truncated = true;
    return out;
  };
  return { text, flag: () => (truncated ? { truncated: true as const } : {}) };
}

/** The deterministic newest of a set of releases (ties: lowest ID). */
function newest(rows: readonly { id: string; version: string }[]): { id: string; version: string } | null {
  let best: { id: string; version: string } | null = null;
  for (const row of rows) {
    const order = best === null ? 1 : compareSemver(row.version, best.version);
    if (best === null || order > 0 || (order === 0 && row.id < best.id)) best = row;
  }
  return best;
}
function reference(row: { id: string; version: string } | null, mark: ActionDisplayMark) {
  if (!row) return null;
  const b = bounded(mark);
  return { id: b.text(row.id, "releaseId"), version: b.text(row.version, "version"), ...b.flag() };
}

/** URL members (decisions 22 and 32): the parsed host and port, the raw path
 *  and query, the IP-literal flag; or, for a URL that fails acceptance, only
 *  the bounded raw string. A host is never guessed. */
function urlMembers(raw: string, b: ReturnType<typeof bounded>) {
  const url = parseReleaseUrl(raw);
  if (!url) return { urlRaw: b.text(raw, "url") };
  const host = b.text(url.host, "host");
  return { urlHost: host, urlPort: url.port, urlPathAndQuery: b.text(url.pathAndQuery, Math.max(2, PLATFORM_DISPLAY_FIELD_BYTES.url - encodedLength(host))),
    urlHostIsIpLiteral: url.hostIsIpLiteral };
}

function presentPublish(body: Record<string, unknown>, dependents: readonly string[] | null, mark: ActionDisplayMark) {
  const state = parseReleasePreState(dependents);
  if (!state.tuple || state.target) throw new Error("Invalid release pre-state");
  const version = str(body.version);
  const acceptable = releaseInputError(body as unknown as AgentReleaseInputFields) === null;
  const release = bounded(mark), artifact = bounded(mark);
  const [channel, os, arch] = state.tuple;
  // Ordering (decision 26): a value the comparator cannot order exactly, in
  // the new input or any bound row of the tuple, makes every newest claim
  // unspecified, which is true whatever the sort does.
  const indeterminate = !semverOrderingIsExact(version) || state.releases.some(row => !semverOrderingIsExact(row.version));
  const reuse = state.sameHash.filter(row => row.version !== version || row.channel !== channel || row.os !== os || row.arch !== arch)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const catalog = {
    ...(indeterminate ? { ordering: "indeterminate" } : {
      newestInTuple: state.releases.every(row => compareSemver(version, row.version) > 0),
      previousNewest: reference(newest(state.releases), mark),
      notNewerThanExisting: state.releases.some(row => compareSemver(row.version, version) >= 0),
    }),
    sameVersionExists: state.releases.some(row => row.version === version || (!indeterminate && compareSemver(row.version, version) === 0)),
    hashReuse: { count: reuse.length, examples: reuse.slice(0, PLATFORM_HASH_REUSE_EXAMPLES).map(row => reference(row, mark)) },
  };
  const notes = typeof body.releaseNotes === "string" ? (() => {
    const b = bounded(mark);
    return { bytes: utf8Bytes(body.releaseNotes), preview: b.text(body.releaseNotes, "notes"), ...b.flag() };
  })() : null;
  const releaseMembers = { version: release.text(version, "version"), channel: release.text(effectiveReleaseChannel(typeof body.channel === "string" ? body.channel : undefined), "channel"),
    os: release.text(str(body.os), "os"), arch: release.text(str(body.arch), "arch"), mandatory: body.mandatory === true, acceptable };
  const artifactMembers = { sha256: artifact.text(str(body.sha256).toLowerCase(), "sha256"), ed25519Signature: artifact.text(str(body.ed25519Signature), "signature"),
    ...urlMembers(str(body.url), artifact), redirects: PLATFORM_RELEASE_REDIRECTS };
  return { affects: "platform", release: { ...releaseMembers, ...release.flag() }, artifact: { ...artifactMembers, ...artifact.flag() }, notes, catalog };
}

function presentDelete(params: Record<string, unknown>, dependents: readonly string[] | null, mark: ActionDisplayMark) {
  const state = parseReleasePreState(dependents);
  if (state.tuple || !state.target || state.sameHash.length) throw new Error("Invalid release pre-state");
  const id = str(params.id), b = bounded(mark);
  const acceptable = releaseIdError(id) === null;
  const target = state.target;
  if ("absent" in target) {
    if (target.id !== id || state.releases.length) throw new Error("Invalid release pre-state");
    return { affects: "platform", target: { id: b.text(id, "targetId"), acceptable, found: false, ...b.flag() }, catalog: null, notDowngraded: true };
  }
  if (target.id !== id) throw new Error("Invalid release pre-state");
  const url = parseReleaseUrl(target.url);
  const members = { id: b.text(id, "targetId"), acceptable, found: true, version: b.text(target.version, "version"), channel: b.text(target.channel, "channel"),
    os: b.text(target.os, "os"), arch: b.text(target.arch, "arch"), mandatory: target.mandatory === "true", sha256: b.text(target.sha256, "sha256"),
    ...(url ? { urlHost: b.text(url.host, "host"), urlPort: url.port } : { urlHost: null, urlUnparseable: true }) };
  const others = state.releases.filter(row => row.id !== target.id);
  const indeterminate = [target, ...others].some(row => !semverOrderingIsExact(row.version));
  return {
    affects: "platform",
    target: { ...members, ...b.flag() },
    catalog: indeterminate ? { ordering: "indeterminate" } : {
      wasNewestInTuple: others.every(row => compareSemver(target.version, row.version) > 0),
      newestAfterRemoval: reference(newest(others), mark),
    },
    // The server's fixed rule (AgentReleaseService.isNewer), always true.
    notDowngraded: true,
  };
}

function presentRetention(body: Record<string, unknown>, dependents: readonly string[] | null, facts: ApiTokenActionDisplayFacts | null) {
  const raw = parseRetentionPreState(dependents);
  const stored = raw === "" ? null : raw;
  const fromDays = effectiveRetentionDays(stored);
  const requested = typeof body.retentionDays === "number" && Number.isFinite(body.retentionDays) ? body.retentionDays : null;
  const to = acceptedRetentionDays(requested);
  const acceptable = to !== null;
  const historyBecomesPrunable = acceptable && to < fromDays;
  // Observed-value guard (decision 20): the request-time counts are shown
  // only when they were taken against the very value that is bound.
  const counts = historyBecomesPrunable && isPlatformRetentionFacts(facts) && (facts.observedRaw ?? "") === raw
    ? { atRequestTime: { olderThanNewWindow: { auditLog: facts.auditLog, auditLogCapped: facts.auditLogCapped,
      securityAudit: facts.securityAudit, securityAuditCapped: facts.securityAuditCapped } } } : {};
  return {
    affects: "platform",
    retentionDays: { from: boundedRetentionValue(stored), to, requested, acceptable, unchanged: acceptable && to === fromDays },
    consequences: { historyBecomesPrunable },
    ...counts,
  };
}

/** The closed, secret-free display of each K/1b platform operation. */
export function presentPlatformActionDisplay(operationId: ApiTokenPlatformActionOperation, input: ApiTokenActionCanonicalInput,
  dependents: readonly string[] | null, mark: ActionDisplayMark, facts: ApiTokenActionDisplayFacts | null): Record<string, unknown> {
  const params = (input.params ?? {}) as Record<string, unknown>, body = (input.body ?? {}) as Record<string, unknown>;
  switch (operationId) {
    case "agentReleases.publish": return presentPublish(body, dependents, mark);
    case "agentReleases.delete": return presentDelete(params, dependents, mark);
    case "audit.updateRetention": return presentRetention(body, dependents, facts);
    default: throw new Error("Unknown platform action operation");
  }
}
