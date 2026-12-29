"use client";

import { relativeToRoot } from "@filestor/shared/paths";
import { usePathGroupGrants, type PathGroupGrants } from "@/lib/hooks";
import { useLinkSession } from "./use-link-session";

export interface AccessTabModel {
  /** The storage volume holding the path, or null if none owns it. */
  volume: { name: string; provider: "r2" | "s3" | "agent"; readMode: "open" | "restricted" } | null;
  relativePath: string | null;
  /** The user's workspace role, once looked up. */
  role: string | null;
  /** Owners and admins also see group grants and Manage access. */
  isManager: boolean;
  grants: PathGroupGrants;
  /** Grants shown from an earlier read whose refresh failed. */
  grantsStale: boolean;
}

/**
 * The Access tab (§ 5.6): who can open the item inside the workspace — its
 * volume, whether the volume is open to every member or restricted to group
 * grants, and the user's role; managers also see the groups whose grants
 * cover it (requested for managers only) and can open Manage access.
 */
export function useAccessTab(path: string | null, active: boolean): AccessTabModel {
  const { root, role, isManager } = useLinkSession(path);
  const relativePath = root && path ? relativeToRoot(root.path, path) : null;
  const grants = usePathGroupGrants(active && isManager && root ? root.id : null, active && isManager ? relativePath : null);
  return {
    volume: root ? { name: root.name, provider: root.provider, readMode: root.readMode } : null,
    relativePath,
    role,
    isManager,
    grants,
    grantsStale: grants.status === "ready" && grants.error !== null,
  };
}
