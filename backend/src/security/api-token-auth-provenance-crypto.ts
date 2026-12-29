import { createHash } from "node:crypto";
import type { AuthProvenanceDigestPort } from "../services/api-token-auth-provenance-ports";
export class AuthProvenanceDigest implements AuthProvenanceDigestPort {
  hash(kind: "state" | "nonce" | "pkce" | "identity" | "challenge", value: string): string {
    if (!value || value.length > 4096) throw new Error("Invalid auth association");
    return createHash("sha256").update(JSON.stringify(["filestor:auth-provenance:v1", kind, value])).digest("hex");
  }
}
