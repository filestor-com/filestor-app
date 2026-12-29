/** F/2b `organization-cascade` reviewed state (docs/design/api-token-organization-mutations.md
 *  §7.1): the one encoding of the member and invitation rows a bound
 *  organization deletion removes. The J/4 find-or-create snapshot, the
 *  redemption recompute and the deletion transaction's authoritative check
 *  all map their rows through this one pure helper, so equal row sets always
 *  give equal fingerprints. Sorted, tagged canonical JSON tuples. */
export function organizationCascadeIds(memberIds: readonly string[], invitationIds: readonly string[]): string[] {
  const keys = [...memberIds.map(id => ["membership", id] as const), ...invitationIds.map(id => ["invitation", id] as const)];
  if (keys.some(([, id]) => typeof id !== "string" || id.length === 0)) throw new Error("Invalid organization cascade key");
  return keys.map(key => JSON.stringify(key)).sort();
}

/** Counts for the approval display, from the same encoded snapshot. A
 *  malformed key fails closed. */
export function organizationCascadeCounts(ids: readonly string[]): { members: number; invitations: number } {
  const counts = { members: 0, invitations: 0 };
  for (const id of ids) {
    const tuple = JSON.parse(id) as unknown;
    if (!Array.isArray(tuple) || tuple.length !== 2 || typeof tuple[1] !== "string") throw new Error("Invalid organization cascade key");
    if (tuple[0] === "membership") counts.members++;
    else if (tuple[0] === "invitation") counts.invitations++;
    else throw new Error("Invalid organization cascade key");
  }
  return counts;
}
