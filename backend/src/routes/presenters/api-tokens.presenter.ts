import type { ApiTokenMetadataRecord } from "../../services/api-token-ports";
import type { ApiTokenActionIntentRecord, ApiTokenIntentRecord } from "../../services/api-token-intent-ports";
import type { ApiTokenFlowState } from "../../services/api-token-management-ports";
import type { ApiTokenActionReviewDto, ApiTokenMetadataDto, ApiTokenReviewDto } from "../../../shared/src/api-tokens";
export function presentApiToken(row: ApiTokenMetadataRecord): ApiTokenMetadataDto {
  return { id: row.id, formatVersion: row.formatVersion, name: row.name, organizationId: row.organizationId, memberId: row.memberId,
    scopes: [...row.scopes], createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null, lastUsedAt: row.lastUsedAt?.toISOString() ?? null };
}
export function presentApiTokenReview(row: ApiTokenIntentRecord, state: ApiTokenFlowState): ApiTokenReviewDto {
  return { intentId: row.id, organizationId: row.organizationId, name: row.name, scopes: [...row.scopes], expiresAt: row.expiresAt.toISOString(),
    phase: state.phase, proofExpiresAt: state.phase === "verified" ? new Date(state.expiresAt).toISOString() : null };
}
/** J/4.3 approval-flow progress (§4.7). Purpose and request ID come only from
 *  the signed flow and its persisted intent; no display, digest or token. */
export function presentApiTokenActionReview(row: Pick<ApiTokenActionIntentRecord, "actionRequestId">, state: ApiTokenFlowState): ApiTokenActionReviewDto {
  return { purpose: "action", actionRequestId: row.actionRequestId, phase: state.phase,
    proofExpiresAt: state.phase === "verified" ? new Date(state.expiresAt).toISOString() : null };
}
/** The same progress shape for a just-started approval flow. */
export const presentApiTokenActionProgress = (actionRequestId: string, state: ApiTokenFlowState): ApiTokenActionReviewDto =>
  presentApiTokenActionReview({ actionRequestId }, state);
