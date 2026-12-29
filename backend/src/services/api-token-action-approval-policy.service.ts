import { roles } from "@filestor/shared/permissions";
import { isApiTokenPlatformActionOperation, type ApiTokenActionRequestRecord, type ApiTokenActionTokenFacts } from "./api-token-action-proof-ports";
import type { ApiTokenActionIntentRecord } from "./api-token-intent-ports";
import { ApiTokenIntentError, isIntentDate } from "./api-token-intent.service";
import { ApiTokenActionProofError } from "./api-token-action-proof.service";
import type { ApiTokenIssuanceFacts } from "./api-token-issuance-ports";
import { isActiveBan } from "./identity-policy";

/** The facts an approval decision reads, all under the caller's D/1–D/4
 *  owner → security → (org) → member → session locks. */
export interface ApiTokenActionApprovalFacts {
  readonly intent: ApiTokenActionIntentRecord;
  readonly request: ApiTokenActionRequestRecord | null;
  readonly token: ApiTokenActionTokenFacts | null;
  readonly facts: Pick<ApiTokenIssuanceFacts, "user" | "member">;
  /** Time sampled after the caller's last lock wait. */
  readonly at: Date;
}

/** J/4.3 action-approval policy (§4.4). It replaces D/4's issuance policy for
 *  `purpose = 'action'`: a live, non-banned user; the exact member binding with
 *  a recognized role; the requesting token unrevoked and unexpired; and the
 *  request bound to the same user, workspace, member and digest. Role
 *  sufficiency, scope and billing are NOT decided here: the real route
 *  predicate re-evaluates them at redemption (§4.5), so a demotion between
 *  approval and redemption still denies. Pure: no I/O, no clock of its own. */
/** Session, user, member or binding failures throw ApiTokenIntentError (D/5's
 *  401 at reauth start, D/5 R3's 403 REAUTH_REQUIRED at approve); a missing,
 *  unbound, revoked or expired requesting token throws ACTION_PROOF_CLOSED. */
export function requireActionApprovalAuthority(input: ApiTokenActionApprovalFacts): ApiTokenActionRequestRecord {
  const { intent, request, token, facts, at } = input;
  if (!isIntentDate(at) || !request) throw new ApiTokenIntentError();
  const binding = (value: { userId: string; organizationId: string; memberId: string }) =>
    value.userId === intent.userId && value.organizationId === intent.organizationId && value.memberId === intent.memberId;
  if (request.id !== intent.actionRequestId || !binding(request) || request.actionDigest !== intent.requestHash) throw new ApiTokenIntentError();
  if (facts.user.id !== intent.userId || (facts.user.banExpires !== null && !isIntentDate(facts.user.banExpires))
    || isActiveBan(facts.user, at)) throw new ApiTokenIntentError();
  if (facts.member.id !== intent.memberId || facts.member.userId !== intent.userId || facts.member.organizationId !== intent.organizationId
    || !Object.hasOwn(roles, facts.member.role)) throw new ApiTokenIntentError();
  // K/1b platform branch (docs/design/api-token-platform-authority.md §6.4,
  // decisions 11 and 12), over the same locked facts at reauth start and at
  // approve: a request whose owner's STORED appRole is not app_admin can never
  // redeem (closed, not a session failure), and a platform approval needs
  // enrolled MFA, so it always includes a fresh second-factor challenge.
  if (isApiTokenPlatformActionOperation(request.operationId)) {
    if (facts.user.appRole !== "app_admin") throw new ApiTokenActionProofError("ACTION_PROOF_CLOSED");
    if (facts.user.mfaRequired !== true) throw new ApiTokenActionProofError("ACTION_PROOF_MFA_REQUIRED");
  }
  if (!token) throw new ApiTokenActionProofError("ACTION_PROOF_CLOSED");
  // Token-side closure (owner decision on J/4.3): the approver's session and
  // authority are fine, but this request can never be approved or redeemed.
  // It is ACTION_PROOF_CLOSED (409), not a session or fresh-proof failure, so
  // no UI is sent back to sign-in or reauthentication for it.
  if (token.tokenId !== request.tokenId || !binding(token) || token.revokedAt !== null
    || !isIntentDate(token.expiresAt) || token.expiresAt <= at) throw new ApiTokenActionProofError("ACTION_PROOF_CLOSED");
  return request;
}
