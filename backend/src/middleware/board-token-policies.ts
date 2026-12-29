// Board's API-token route policies (I1, docs/design/board-token-scopes.md).
// `workspace` mode with no RBAC permission: the scope says what kind of
// request a token may make, and the Board services still decide the live
// board tier (viewer, editor, manager) on every request. Billing is strict
// for tokens. A route not given one of these keeps `apiTokenUnavailable`.
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";

export const BOARD_TOKEN_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["boards:read"], permission: null, billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

/** I1b: issue, comment and image writes; the services keep their editor floor. */
export const BOARD_TOKEN_WRITE = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["boards:write"], permission: null, billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

/** I1c: management that changes no access and copies or deletes no content;
 *  the services keep their admin/owner floor. Sensitive management stays
 *  `apiTokenUnavailable` until it has a proof classification. */
export const BOARD_TOKEN_MANAGE = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["boards:manage"], permission: null, billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };
