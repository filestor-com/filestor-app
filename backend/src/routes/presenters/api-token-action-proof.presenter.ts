import type {
  ApiTokenAccountDisplayFacts, ApiTokenActionCanonicalInput, ApiTokenActionDisplayFacts, ApiTokenActionOperation, ApiTokenActionRequestRecord,
  ApiTokenActionRequestState, ApiTokenActionResolvedTarget,
} from "../../services/api-token-action-proof-ports";
import { presentPlatformActionDisplay } from "./api-token-platform-action.presenter";
import { customDomainSaveTarget, normalizePublishHandle } from "../../utils/publish-domain";
import { organizationCascadeCounts } from "../../utils/organization-prestate";
import { apiTokenActionApprovalPath, type ApiTokenActionApprovalDto, type ApiTokenActionProofDto } from "../../../shared/src/api-tokens";
import type { ApiTokenActionApprovalItem } from "../../services/api-token-action-approval.service";

/** Keyed short mark of a full value (supplied by the action-proof crypto). */
export type ActionDisplayMark = (value: string) => string;

/** Per-field bounds, in canonical-JSON bytes of the string value including
 *  its quotes (A.5, A.11). Every display shape below stays within the 2 KiB
 *  persisted bound even when every field is at its limit; the census test
 *  proves it for adversarial (multi-byte and escape-heavy) inputs. */
export const ACTION_DISPLAY_FIELD_BYTES = Object.freeze({ id: 96, name: 128, short: 48, host: 128, path: 256,
  // J/4.6: every valid handle (≤ 40 ASCII) and hostname (≤ 253 ASCII) fits
  // untruncated; only a refused `requested` value can be cut.
  handle: 48, domain: 256,
  // G/1: every accepted invitation address (≤ 254 ASCII) fits untruncated.
  email: 256 });
export const ACTION_DISPLAY_ROOT_IDS = 8;

const encoder = new TextEncoder();
const encodedLength = (value: string) => encoder.encode(JSON.stringify(value)).length;

/** Deterministic truncation (A.0 round 5): a value whose encoded length
 *  exceeds `maxBytes` is cut at a code-point boundary and suffixed with a
 *  visible marker carrying a short keyed hash of the FULL value, so two long
 *  values that share a prefix stay distinguishable and nothing exceeds the
 *  bound. Shorter values are stored unchanged. */
export function boundActionDisplayText(value: string, maxBytes: number, mark: ActionDisplayMark): string {
  if (encodedLength(value) <= maxBytes) return value;
  const suffix = `…[truncated:${mark(value)}]`;
  let budget = maxBytes - encodedLength(suffix); // includes both quotes once
  let out = "";
  for (const char of value) {
    const size = encodedLength(char) - 2;
    if (size > budget) break;
    out += char; budget -= size;
  }
  return out + suffix;
}

type Projected = { params: Record<string, unknown>; body: Record<string, unknown> };
type Targets = ReadonlyArray<ApiTokenActionResolvedTarget | null>;
type Bound = (value: string, field: keyof typeof ACTION_DISPLAY_FIELD_BYTES) => string;

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
/** A resolved target is shown with its stable ID (the one the digest binds);
 *  an unresolved one shows the ID with `found: false` (decision 9). */
function target(id: string, resolved: ApiTokenActionResolvedTarget | null | undefined, bound: Bound) {
  return { id: bound(id, "id"), name: resolved ? bound(resolved.name, "name") : null, found: !!resolved };
}

/** Counts by kind over the one dependent snapshot whose fingerprint is
 *  stored (§4.2, A.10 item 17). A malformed key fails closed. */
function tally(dependents: readonly string[] | null) {
  const counts = { root: [] as string[], acl: 0, share: 0, member: 0 };
  for (const key of dependents ?? []) {
    const tuple = JSON.parse(key) as unknown;
    if (!Array.isArray(tuple) || tuple.some(part => typeof part !== "string")) throw new Error("Invalid impact key");
    if (tuple[0] === "root" && tuple.length === 2) counts.root.push(tuple[1]);
    else if (tuple[0] === "acl" && tuple.length === 4) counts.acl++;
    else if (tuple[0] === "share" && tuple.length === 2) counts.share++;
    else if (tuple[0] === "member" && tuple.length === 2) counts.member++;
    else throw new Error("Invalid impact key");
  }
  counts.root.sort();
  return counts;
}

function endpointHost(endpoint: string): string | null {
  // Only the host: never userinfo, path or query of a configured endpoint.
  try { return new URL(endpoint).host || null; } catch { return null; }
}

/** The one fingerprinted J/4.6 pre-state tuple of an account-scope request
 *  (utils/publish-prestate.ts). A malformed snapshot fails closed. */
function accountPreState(dependents: readonly string[] | null, kind: "handle" | "domain"): string[] {
  if (!dependents || dependents.length !== 1) throw new Error("Invalid account pre-state");
  const tuple = JSON.parse(dependents[0]!) as unknown;
  if (!Array.isArray(tuple) || tuple.some(part => typeof part !== "string") || tuple[0] !== kind
    || tuple.length !== (kind === "handle" ? 2 : 4)) throw new Error("Invalid account pre-state");
  if (kind === "domain" && (!["0", "1"].includes(tuple[2]) || !["0", "1"].includes(tuple[3]))) throw new Error("Invalid account pre-state");
  return tuple as string[];
}

/** J/4.6 `publish.handle.update` display (§4.3). Every bound member (`from`,
 *  `unchanged`, `oldHandleReleased`) comes from the fingerprinted pre-state;
 *  only `atRequestTime` reads the unbound display facts. */
/** The J/4.6 account facts, or a closed failure for any other kind. */
function accountFacts(facts: ApiTokenActionDisplayFacts | null): ApiTokenAccountDisplayFacts {
  if (!facts || "kind" in facts) throw new Error("Missing account display facts");
  return facts;
}

function presentHandleDisplay(body: Record<string, unknown>, dependents: readonly string[] | null,
  displayFacts: ApiTokenActionDisplayFacts | null, bound: Bound): Record<string, unknown> {
  const facts = accountFacts(displayFacts);
  const [, slug] = accountPreState(dependents, "handle");
  const from = slug ? bound(slug, "handle") : null;
  const requested = str(body.slug) ?? "";
  const normalized = normalizePublishHandle(requested);
  const acceptable = normalized !== null;
  const to = acceptable ? bound(normalized, "handle") : null;
  const unchanged = acceptable && to === from;
  const oldHandleReleased = from !== null && acceptable && !unchanged;
  return {
    affects: "account",
    handle: { from, to, ...(acceptable ? {} : { requested: bound(requested, "handle") }), acceptable, unchanged },
    oldHandleReleased,
    atRequestTime: { livePrettyUrls: oldHandleReleased ? facts.aliasPages : 0 },
  };
}

/** J/4.6 `publish.domain.update` display (§4.3), following the handler's own
 *  branches. `from`, `previous` and `consequences` come from the fingerprinted
 *  pre-state; `atRequestTime` reads the unbound display facts, and
 *  routability is stated only for the very hostname the human reviews. */
function presentDomainDisplay(body: Record<string, unknown>, dependents: readonly string[] | null,
  displayFacts: ApiTokenActionDisplayFacts | null, bound: Bound): Record<string, unknown> {
  const facts = accountFacts(displayFacts);
  const [, hostname, verified, provider] = accountPreState(dependents, "domain");
  const from = hostname ? bound(hostname, "domain") : null;
  const raw = body.domain;
  const target = customDomainSaveTarget(typeof raw === "string" ? raw : null);
  const acceptable = target !== undefined;
  const to = acceptable && target !== null ? bound(target, "domain") : null;
  const clear = acceptable && target === null;
  const unchanged = acceptable && to === from;
  const changes = acceptable && !unchanged;
  const previous = { verified: verified === "1", providerHostname: provider === "1" };
  // Routability is the observed hostname's; it is shown only when that is
  // exactly the fingerprinted `from`, otherwise unknown (null, not rendered).
  const oldHostnameRoutable = facts.observedHostname === (from === null ? null : hostname) ? facts.domainRoutable : null;
  return {
    affects: "account",
    domain: { from, to, ...(acceptable ? {} : { requested: bound(typeof raw === "string" ? raw : "", "domain") }), acceptable, clear, unchanged },
    previous,
    consequences: {
      verificationReset: changes && from !== null,
      newChallengeIssued: changes && to !== null,
      verifiedAssociationRemoved: changes && from !== null && previous.verified,
      providerHostnameDeletionAttempted: changes && from !== null && previous.providerHostname,
    },
    atRequestTime: {
      oldHostnameRoutable,
      ...(oldHostnameRoutable === true ? { livePages: facts.aliasPages } : {}),
      handleCreatedIfMissing: !facts.profileExists,
    },
  };
}

/** The closed, secret-free display projection of each §6.1 operation and of
 *  the two J/4.6 account-scope operations. It reads only the descriptor's
 *  projected input, the resolved targets, the dependent snapshot and (account
 *  scope only) the display-only facts. `roots.create` never includes
 *  `accessKeyId` or `secretAccessKey` (T8); no body value outside the listed
 *  fields appears. No account display carries a verification token, provider
 *  ID, page or workspace identifier. */
export function presentActionDisplay(operationId: ApiTokenActionOperation, input: ApiTokenActionCanonicalInput,
  dependents: readonly string[] | null, targets: Targets, mark: ActionDisplayMark,
  facts: ApiTokenActionDisplayFacts | null = null): Record<string, unknown> {
  const bound: Bound = (value, field) => boundActionDisplayText(value, ACTION_DISPLAY_FIELD_BYTES[field], mark);
  const { params, body } = { params: (input.params ?? {}) as Projected["params"], body: (input.body ?? {}) as Projected["body"] };
  const optional = (key: string, field: keyof typeof ACTION_DISPLAY_FIELD_BYTES, value = str(body[key])) =>
    value === undefined ? {} : { [key]: bound(value, field) };
  const id = str(params.id) ?? "";
  switch (operationId) {
    case "roots.create": {
      const endpoint = str(body.endpoint);
      return {
        name: bound(str(body.name) ?? "", "name"), provider: bound(str(body.provider) ?? "", "short"),
        ...optional("bucket", "host"), ...(endpoint === undefined ? {} : { endpointHost: (() => {
          const host = endpointHost(endpoint); return host === null ? null : bound(host, "host");
        })() }),
        ...optional("region", "host"), ...optional("prefix", "path"),
        ...(str(body.agentId) === undefined ? {} : { agent: target(str(body.agentId)!, targets[0], bound) }),
        ...optional("agentRootPath", "path"),
      };
    }
    case "roots.delete": {
      const counts = tally(dependents), root = targets[0];
      return { root: target(id, root, bound), provider: root?.kind === "root" ? bound(root.provider, "short") : null,
        aclGrants: counts.acl, shareLinks: counts.share };
    }
    case "roots.updateReadMode": {
      const root = targets[0];
      return { root: target(id, root, bound),
        readMode: { from: root?.kind === "root" ? bound(root.readMode, "short") : null, to: bound(str(body.readMode) ?? "", "short") } };
    }
    case "roots.updateVersioning":
      return { root: target(id, targets[0], bound), versioning: body.enabled === true ? "enable" : "suspend" };
    case "agents.create":
      // The enrollment secret is returned to the token caller after proof.
      return { name: bound(str(body.name) ?? "", "name"), ...optional("tunnelHostname", "host"), enrollmentSecretReturned: true };
    case "agents.delete": {
      const counts = tally(dependents);
      return { agent: target(id, targets[0], bound),
        roots: { count: counts.root.length, ids: counts.root.slice(0, ACTION_DISPLAY_ROOT_IDS).map(rootId => bound(rootId, "id")),
          omitted: Math.max(0, counts.root.length - ACTION_DISPLAY_ROOT_IDS) },
        aclGrants: counts.acl, shareLinks: counts.share };
    }
    case "agents.setTunnel": {
      const action = str(body.action) ?? "";
      return { agent: target(id, targets[0], bound), action: bound(action, "short"), ...optional("hostname", "host"),
        oneTimeKeyReturned: action === "enable" || action === "rotate" };
    }
    case "groups.delete": {
      const counts = tally(dependents);
      return { group: target(id, targets[0], bound), members: counts.member, aclGrants: counts.acl };
    }
    case "groups.addMember": case "groups.removeMember": {
      const userId = str(operationId === "groups.addMember" ? body.userId : params.userId) ?? "";
      const member = targets[1];
      return { group: target(id, targets[0], bound),
        member: { userId: bound(userId, "id"), name: member ? bound(member.name, "name") : null, found: !!member } };
    }
    case "groups.grantAcl": case "groups.revokeAcl":
      return { group: target(id, targets[0], bound), root: target(str(body.rootId) ?? "", targets[1], bound),
        path: bound(str(body.path) ?? "", "path"),
        ...(operationId === "groups.grantAcl" ? { permission: bound(str(body.permission) ?? "viewer", "short") } : {}) };
    case "publish.handle.update":
      return presentHandleDisplay(body, dependents, facts, bound);
    case "publish.domain.update":
      return presentDomainDisplay(body, dependents, facts, bound);
    case "agentReleases.publish": case "agentReleases.delete": case "audit.updateRetention":
      return presentPlatformActionDisplay(operationId, input, dependents, mark, facts);
    case "organization.transferOwnership": {
      // F/2b §6: the target member with its stable member and user IDs; the
      // approver (this token's member) is demoted to admin by the same write.
      const memberId = str(body.memberId) ?? "";
      const resolved = targets[0];
      const member = resolved?.kind === "membership" ? resolved : null;
      return { affects: "workspace",
        newOwner: { memberId: bound(memberId, "id"), userId: member ? bound(member.userId, "id") : null, name: member ? bound(member.name, "name") : null,
          currentRole: member ? bound(member.role, "short") : null, found: !!member },
        yourRoleAfter: "admin" };
    }
    case "organization.bound.delete": {
      // F/2b §7.1: counts from the one fingerprinted snapshot; irreversible,
      // ends this token, and refused while billing is not verified ended.
      const counts = organizationCascadeCounts(dependents ?? []);
      // Every invitation row (pending, accepted, rejected or canceled) is
      // bound and removed, so the count is labeled as records.
      return { affects: "workspace", members: counts.members, invitationRecords: counts.invitations, irreversible: true,
        endsThisToken: true, requiresVerifiedEndedBilling: true };
    }
    case "organization.invitations.create":
      // G/1 §6: the invitee and role; the token caller receives the new
      // invitation's ID. Since SEC-02 that ID is an administrative
      // identifier, not an accept capability (the emailed acceptance secret
      // never leaves the invitee's inbox).
      return { affects: "workspace", invitee: { email: bound(str(body.email) ?? "", "email"), role: bound(str(body.role) ?? "", "short") },
        expiresInDays: 7, returnsInvitationId: true };
    default: throw new Error("Unknown action operation");
  }
}

/** The reply deadline for the reported state (§5.2): admission while
 *  pending, proof once approved, otherwise the hard deadline. */
function deadline(state: ApiTokenActionRequestState, row: ApiTokenActionRequestRecord): Date {
  if (state === "pending") return row.admissionExpiresAt;
  if (state === "approved" && row.proofExpiresAt) return row.proofExpiresAt;
  return row.hardExpiresAt;
}

/** `actionProof` continuation member. `invalid` hides every reference field,
 *  so unknown, foreign, other-token and mismatched references are one reply. */
export function presentActionProofContinuation(state: ApiTokenActionRequestState, row: ApiTokenActionRequestRecord | null): ApiTokenActionProofDto {
  if (state === "invalid" || !row) return { id: null, state: "invalid", operationId: null, expiresAt: null, approvalPath: null };
  return presentActionProofStatus(state, row);
}

/** PAT status reply for the presenting token's own request (§5.3). */
export function presentActionProofStatus(state: ApiTokenActionRequestState, row: ApiTokenActionRequestRecord): ApiTokenActionProofDto {
  return { id: row.id, state, operationId: row.operationId, expiresAt: deadline(state, row).toISOString(),
    approvalPath: apiTokenActionApprovalPath(row.id) };
}

/** J/4.3 approval-page projection (§5.4, T3): the stored secret-free display
 *  (canonical JSON of a closed projection, every target with its stable ID),
 *  the requesting token's name and public ID, and the bound workspace. No
 *  digest, fingerprint, epoch or raw input. */
export function presentActionApproval(item: ApiTokenActionApprovalItem): ApiTokenActionApprovalDto {
  const row = item.request;
  const display = JSON.parse(row.display) as unknown;
  if (!display || typeof display !== "object" || Array.isArray(display)) throw new Error("Invalid stored display");
  return { id: row.id, state: item.state, operationId: row.operationId, display: display as Record<string, unknown>,
    createdAt: row.createdAt.toISOString(), expiresAt: deadline(item.state, row).toISOString(),
    organization: { id: item.organization.id, name: item.organization.name },
    token: { id: item.token.id, name: item.token.name, createdAt: item.token.createdAt.toISOString() },
    selfDestructive: item.selfDestructive };
}
