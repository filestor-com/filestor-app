import type { WorkspaceIdentity } from "@/lib/hooks";

/** Every GitHub integration query starts with this, keyed by user,
 *  workspace and role, so one identity's accounts never paint for another. */
export function githubQueryPrefix(identity: WorkspaceIdentity) {
  return ["github", identity.userId, identity.organizationId, identity.role] as const;
}

export function githubAccountsKey(identity: WorkspaceIdentity) {
  return [...githubQueryPrefix(identity), "accounts"] as const;
}

export function githubAccountKey(identity: WorkspaceIdentity, accountId: string) {
  return [...githubQueryPrefix(identity), "account", accountId] as const;
}

export function githubRepositoriesKey(identity: WorkspaceIdentity, accountId: string) {
  return [...githubAccountKey(identity, accountId), "repositories"] as const;
}

export function githubFlowKey(identity: WorkspaceIdentity, flowId: string) {
  return [...githubQueryPrefix(identity), "flow", flowId] as const;
}
