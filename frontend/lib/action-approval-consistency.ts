/** Cross-field display invariants, after closed shape validation. These only
 * reject contradictory projected facts; they never authorize or fetch impact. */
export function consistentActionDisplay(operation: string, display: Readonly<Record<string, unknown>>): boolean {
  const object = (value: unknown) => value as Record<string, unknown>;
  for (const key of ["root", "agent", "group", "member", "newOwner"]) {
    if (!display[key]) continue;
    const target = object(display[key]);
    if (target.found !== (target.name !== null)) return false;
    if (key === "newOwner" && (target.found !== (target.userId !== null) || target.found !== (target.currentRole !== null))) return false;
  }
  if (operation === "roots.delete" && object(display.root).found !== (display.provider !== null)) return false;
  if (operation === "roots.updateReadMode" && object(display.root).found !== (object(display.readMode).from !== null)) return false;
  if (operation === "agents.setTunnel" && display.oneTimeKeyReturned !== (display.action === "enable" || display.action === "rotate")) return false;
  if (operation === "publish.handle.update" || operation === "publish.domain.update") {
    const change = object(display[operation === "publish.handle.update" ? "handle" : "domain"]);
    if (change.unchanged !== (change.acceptable && change.to === change.from)) return false;
    const changes = change.acceptable && !change.unchanged;
    if (operation === "publish.handle.update") {
      if (display.oldHandleReleased !== (change.from !== null && changes)) return false;
      if (!display.oldHandleReleased && object(display.atRequestTime).livePrettyUrls !== 0) return false;
    } else {
      if (change.clear !== (change.acceptable && change.to === null)) return false;
      const facts = object(display.previous), consequences = object(display.consequences);
      if (consequences.verificationReset !== (changes && change.from !== null)
        || consequences.newChallengeIssued !== (changes && change.to !== null)
        || consequences.verifiedAssociationRemoved !== (changes && change.from !== null && facts.verified)
        || consequences.providerHostnameDeletionAttempted !== (changes && change.from !== null && facts.providerHostname)) return false;
    }
  }
  if (operation === "agentReleases.publish") {
    const catalog = object(display.catalog);
    if ("urlRaw" in object(display.artifact) && object(display.release).acceptable) return false;
    if (catalog.ordering !== "indeterminate" && (catalog.newestInTuple === catalog.notNewerThanExisting
      || (catalog.sameVersionExists && !catalog.notNewerThanExisting)
      || (catalog.previousNewest === null && !catalog.newestInTuple))) return false;
  }
  if (operation === "agentReleases.delete" && display.catalog) {
    const catalog = object(display.catalog);
    if (catalog.ordering !== "indeterminate" && catalog.newestAfterRemoval === null && !catalog.wasNewestInTuple) return false;
  }
  if (operation === "audit.updateRetention") {
    const days = object(display.retentionDays), consequences = object(display.consequences);
    if (days.acceptable !== (days.to !== null)) return false;
    if (!days.acceptable && (days.unchanged || consequences.historyBecomesPrunable)) return false;
    if (typeof days.from === "number" && (days.unchanged !== (days.acceptable && days.to === days.from)
      || consequences.historyBecomesPrunable !== (days.acceptable && (days.to as number) < days.from))) return false;
    if (typeof days.from === "string" && (days.unchanged || consequences.historyBecomesPrunable !== days.acceptable)) return false;
    if (display.atRequestTime && !consequences.historyBecomesPrunable) return false;
  }
  return true;
}
