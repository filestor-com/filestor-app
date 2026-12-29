// Route grants are additive. Live database and Board access are checked by
// their services, including on replay. No grant implies a read scope.
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";

type Scope = "issues:read" | "issues:write" | "issues:manage" | "boards:read" | "boards:write";
function workspace(...scopes: [Scope, ...Scope[]]) {
  return { detail: { "x-filestor-api-token": {
    mode: "workspace", scopes, permission: null, billing: "strict", humanProof: "not-required",
  } satisfies ApiTokenRoutePolicy } };
}

export const ISSUE_TOKEN_READ = workspace("issues:read");
export const ISSUE_TOKEN_WRITE = workspace("issues:write");
export const ISSUE_TOKEN_MANAGE = workspace("issues:manage");
export const TICKET_LINK_READ = workspace("boards:read", "issues:read");
export const TICKET_LINK_WRITE = workspace("boards:write", "issues:read");
