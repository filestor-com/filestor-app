import type { PrincipalResponse } from "@filestor/shared/principal";
import type { PrincipalReadResult } from "../../services/principal-read-ports";

export function presentPrincipal(result: PrincipalReadResult): PrincipalResponse {
  return {
    user: { id: result.user.id, name: result.user.name },
    authentication: result.authentication.kind === "session" ? { kind: "session" } : {
      kind: "apiToken", id: result.authentication.id,
      scopes: [...result.authentication.scopes], expiresAt: result.authentication.expiresAt.toISOString(),
    },
    organization: result.organization ? {
      id: result.organization.id, memberId: result.organization.memberId,
      role: result.organization.role, recognizedRole: result.organization.recognizedRole,
    } : null,
  };
}
