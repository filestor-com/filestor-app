/** Called only after the presentation rules have validated the complete record.
 * These sentences interpret server-projected facts; they never authorize or
 * recompute impact. Dynamic values remain literal text, never HTML or links. */
export function actionApprovalConsequences(operation: string, display: Readonly<Record<string, unknown>>, literal: (value: string) => string): string[] {
  const messages: string[] = [];
  const object = (key: string) => display[key] as Record<string, unknown>;
  const text = (value: unknown) => literal(String(value));
  if (display.affects === "platform") messages.push("This changes the Filestor service for every workspace and every agent; the workspace is only where this token was issued.");
  if (display.affects === "account") messages.push("This affects your account across all workspaces.");
  const shortened = (value: unknown): boolean => !!value && typeof value === "object"
    && ((value as Record<string, unknown>).truncated === true || Object.values(value).some(shortened));
  if (shortened(display)) messages.push("Shortened; the full stored value is what you approve. Keep the truncation markers when comparing values.");
  else messages.push("The server may shorten long values with …[truncated:<hash>]. That text can also be literal input. If a value was shortened, the full stored value is what you approve.");
  for (const [key, label] of [["root", "Root"], ["agent", "Agent"], ["group", "Group"], ["member", "Member"], ["newOwner", "New owner"]]) {
    const target = display[key] as Record<string, unknown> | undefined;
    if (target?.found === false) messages.push(`${label}: not found in this workspace. This lookup result alone does not refuse the request.`);
  }
  if (operation === "publish.handle.update") {
    const handle = object("handle");
    if (handle.acceptable === false) messages.push("The server will reject this handle; deny it.");
    if (display.oldHandleReleased === true) messages.push(`When this change commits, the old handle ${text(handle.from)} is released and its pretty URLs stop resolving. At request time, ${text(object("atRequestTime").livePrettyUrls)} live pretty URLs were affected.`);
  }
  if (operation === "publish.domain.update") {
    const domain = object("domain"), consequences = object("consequences"), observed = object("atRequestTime");
    if (domain.acceptable === false) messages.push("The server will reject this domain; deny it.");
    if (consequences.verifiedAssociationRemoved === true) messages.push(`When this change commits, your verified association with ${text(domain.from)} is removed. Your pages are no longer served there by Filestor, and another user who controls its DNS could verify it.`);
    if (consequences.providerHostnameDeletionAttempted === true) messages.push("Filestor will try to remove the old hostname from its routing provider.");
    if (consequences.verificationReset === true) messages.push("When this change commits, verification of the old hostname is reset.");
    if (consequences.newChallengeIssued === true) messages.push("When this change commits, a new verification challenge is issued for the new hostname.");
    if (observed.handleCreatedIfMissing === true) messages.push("A public handle will be created from your name if you don't have one yet.");
    const changing = domain.acceptable === true && domain.unchanged === false;
    if (observed.oldHostnameRoutable === true) messages.push(`At request time, your pages were being served at ${text(domain.from)}${changing ? "; they will stop being served there" : ""}. At request time, ${text(observed.livePages)} live pages used that hostname.`);
    if (observed.oldHostnameRoutable === false) messages.push("At request time, the old hostname was not serving yet.");
  }
  if (operation === "agentReleases.publish") {
    const release = object("release"), artifact = object("artifact"), catalog = object("catalog");
    const tuple = [release.channel, release.os, release.arch].map(text).join("/");
    if (release.acceptable === false) messages.push("The server will reject this release input; deny it.");
    if (typeof artifact.urlHost === "string") messages.push(`Artifact destination: https://${text(artifact.urlHost)}${artifact.urlPort === null ? "" : ":" + text(artifact.urlPort)}${text(artifact.urlPathAndQuery)}`);
    messages.push("Redirect behavior varies across agent versions. Review the complete artifact destination.");
    if (release.mandatory === true) messages.push("If offered, agents install it even with automatic updates turned off.");
    if (catalog.ordering === "indeterminate") messages.push("Version ordering is indeterminate; no newest-release claim can be made.");
    if (catalog.newestInTuple === true) {
      messages.push(`This is the newest release in ${tuple} when this change commits. Agents are offered the newest release at the time they check.`);
      const previous = catalog.previousNewest as { version: string } | null;
      if (previous) messages.push(`Until this change commits, ${text(previous.version)} is the newest.`);
    }
    if (catalog.notNewerThanExisting === true) messages.push(`When this change commits, ${tuple} already has a release with an equal or higher version, so this one is not the newest then.`);
    if (catalog.sameVersionExists === true) messages.push(`When this change commits, another release in ${tuple} has the same version. Which of equal versions Filestor offers is unspecified.`);
    const reuse = catalog.hashReuse as { count: number };
    if (reuse.count > 0) messages.push(`When this change commits, ${reuse.count} releases under a different version or tuple use the same artifact hash. This can indicate a relabeled old binary; review the listed examples.`);
  }
  if (operation === "agentReleases.delete") {
    const target = object("target"), catalog = display.catalog as Record<string, unknown> | null;
    if (target.acceptable === false) messages.push("The server will reject this ID; deny it.");
    if (target.found === false) messages.push("Not found in the catalog. If it is still absent when this change commits, nothing is removed.");
    if (target.urlUnparseable === true) messages.push("The stored URL cannot be parsed; its host is unknown.");
    if (catalog?.ordering === "indeterminate") messages.push("Version ordering is indeterminate; no newest-release claim can be made.");
    else if (catalog) {
      const tuple = [target.channel, target.os, target.arch].map(text).join("/"), next = catalog.newestAfterRemoval as { version: string } | null;
      messages.push(next ? `When this change commits, the newest remaining release in ${tuple} is ${text(next.version)}. Agents are offered the newest release at the time they check.` : `When this change commits, no release remains in ${tuple}.`);
    }
    messages.push("Filestor offers an agent only a release strictly newer than the version it reports.");
  }
  if (operation === "audit.updateRetention") {
    const days = object("retentionDays"), consequences = object("consequences");
    const previous = typeof days.from === "string" ? "an unusually large stored value" : `${text(days.from)} days`;
    if (days.acceptable === false) messages.push("The server will reject this retention value; deny it.");
    if (typeof days.from === "string") messages.push(`The predecessor is an unusually large stored value, identified by ${text(days.from)}.`);
    if (consequences.historyBecomesPrunable === true) messages.push(`When this change commits, the retention window becomes ${text(days.to)} days instead of ${previous}. Entries older than the window, in every workspace's audit log and in the platform and account security logs, are deleted whenever the pruner runs (sampled on insert, and at startup), and deleted entries cannot be recovered.`);
    if (display.atRequestTime) {
      const counts = object("atRequestTime").olderThanNewWindow as Record<string, unknown>;
      const audit = counts.auditLogCapped ? "more than 10,000" : text(counts.auditLog), security = counts.securityAuditCapped ? "more than 10,000" : text(counts.securityAudit);
      messages.push(`At request time, ${audit} audit-log entries and ${security} security-log entries were older than the new window.`);
    }
  }
  return messages;
}
