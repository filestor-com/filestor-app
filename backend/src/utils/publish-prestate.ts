/** J/4.6 reviewed pre-state keys (docs/design/api-token-account-action-descriptors.md
 *  §4.4, decisions 34–36). One pure helper maps a `publish_profile` row, or its
 *  absence, to the canonical tuples an account-scope impact fingerprint binds.
 *  The impact read port (find-or-create and redemption) and PublishService's
 *  handler-time compare-and-set both call it, so the two sides cannot drift.
 *  Leaf module: no import, no configuration, no evaluation of routability. */

/** The profile columns the pre-state depends on, and nothing else. */
export interface PublishPreStateRow {
  readonly slug: string;
  readonly customDomain: string | null;
  readonly customDomainVerifiedAt: Date | null;
  readonly customDomainCloudflareHostnameId: string | null;
}

export type PublishPreStateKind = "handle" | "domain";

/** Canonical-JSON pre-state IDs:
 *  - handle: `["handle", <slug>]`, or `["handle", ""]` without a row (`""` is
 *    never a valid handle);
 *  - domain: `["domain", <hostname or "">, <"1" if verified>, <"1" if a
 *    provider hostname ID is stored>]`. A missing row and a row with no domain
 *    give the same key (a bootstrap is not a reviewed change, decision 46).
 *  What is deliberately not bound: the page set, the provider ID's value and
 *  statuses, the challenge token and the check time (decisions 35–36). */
export function publishPreStateIds(kind: PublishPreStateKind, row: PublishPreStateRow | null): string[] {
  if (kind === "handle") return [JSON.stringify(["handle", row?.slug ?? ""])];
  if (kind === "domain") {
    return [JSON.stringify(["domain", row?.customDomain ?? "", row?.customDomainVerifiedAt ? "1" : "0",
      row?.customDomainCloudflareHostnameId ? "1" : "0"])];
  }
  throw new Error("Unknown publishing pre-state kind");
}
