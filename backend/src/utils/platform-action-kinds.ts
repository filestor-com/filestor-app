/** K/1b closed platform kinds (docs/design/api-token-platform-authority.md
 *  §6.3–§6.4): pure type guards and the display count cap, shared by the
 *  proof service, the gate, the boundary, the repository and the presenter
 *  without a runtime import of a ports module. Leaf module (type imports only). */
import type {
  ApiTokenActionDisplayFacts, ApiTokenPlatformImpactQuery, ApiTokenPlatformRetentionDisplayFacts,
} from "../services/api-token-action-proof-ports";

/** A count above this renders as "more than 10,000" (decision 20); the raw
 *  read caps each count at one more. */
export const API_TOKEN_RETENTION_COUNT_CAP = 10_000;

export const isPlatformImpactQuery = (query: { readonly kind: string } | null | undefined): query is ApiTokenPlatformImpactQuery =>
  query?.kind === "platform-release-tuple" || query?.kind === "platform-release-target" || query?.kind === "platform-retention";

export const isPlatformRetentionFacts = (facts: ApiTokenActionDisplayFacts | null): facts is ApiTokenPlatformRetentionDisplayFacts =>
  !!facts && "kind" in facts && facts.kind === "platform-retention";
