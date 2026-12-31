"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api-error";
import type { ShareSummary } from "@/lib/api";
import { canManageMembers } from "@/lib/permissions";
import {
  useActiveShareLinks,
  useShareActions,
  useWorkspaceIdentity,
  type PublicLinkQueryStatus,
  type ShareLinkScope,
} from "@/lib/hooks";

export interface PublicLinkRow {
  id: string;
  filename: string;
  filePath: string;
  kind: ShareSummary["kind"];
  tokenPrefix: string;
  expiresAt: string | null;
  accessCount: number;
  /** Whether the signed-in user created it (an admin's list holds others'). */
  createdByYou: boolean;
}

export interface PublicLinksNotice {
  tone: "error" | "info";
  text: string;
}

export interface PublicLinksModel {
  /** `organization` for owners and admins, `mine` for everyone else; `null`
   *  until the active-workspace role is known (nothing is requested then). */
  scope: ShareLinkScope | null;
  /** Signed in without an active workspace: there is nothing to list. */
  noWorkspace: boolean;
  /** The list shown is an earlier read: its last refresh failed, so it may
   *  be out of date (a link made elsewhere may be missing). */
  stale: boolean;
  status: PublicLinkQueryStatus;
  links: PublicLinkRow[];
  retry: () => void;
  /** Links whose revocation is in flight. */
  revoking: ReadonlySet<string>;
  /** Revoke one link. A second request for a link already being revoked is
   *  ignored. */
  revoke: (id: string) => Promise<void>;
  notice: PublicLinksNotice | null;
  dismissNotice: () => void;
}

/** Billing-exempt share lists. The publishing query normally covers the
 *  member's own pages, so admins only need other members' pages here. */
export function usePublicLinks(kind: PublicLinkRow["kind"], othersOnly: boolean): PublicLinksModel {
  const list = usePublicLinkList(kind, othersOnly);
  const actions = useLinkRevocation();
  return { ...list, ...actions };
}

export function usePublicLinkList(kind: PublicLinkRow["kind"], othersOnly: boolean, enabled = true) {
  const { userId, organizationId, role } = useWorkspaceIdentity();
  const scope: ShareLinkScope | null = !enabled || !userId || role === null
    ? null
    : canManageMembers(role) ? "organization" : "mine";
  const query = useActiveShareLinks(scope);
  // Signed in but in no workspace (e.g. the last membership was removed):
  // nothing can be listed until one is joined or created.
  const noWorkspace = userId !== null && organizationId === null;
  const links = useMemo<PublicLinkRow[]>(
    () => query.links
      .filter((link) => link.kind === kind && (!othersOnly || link.createdByUserId !== userId))
      .map((link) => ({
        id: link.id,
        filename: link.filename,
        filePath: link.filePath,
        kind: link.kind,
        tokenPrefix: link.tokenPrefix,
        expiresAt: link.expiresAt,
        accessCount: link.accessCount,
        createdByYou: link.createdByUserId === userId,
      })),
    [query.links, userId, kind, othersOnly],
  );

  return {
    scope,
    noWorkspace,
    stale: !noWorkspace && scope !== null && query.status === "ready" && query.error !== null,
    // The role is still resolving: that is loading, not "nothing to show".
    status: noWorkspace ? "idle" : scope === null && userId ? "loading" : query.status,
    links,
    retry: query.refetch,
  };
}

/** Unpublish and Revoke both end one share, even during a billing lapse. */
export function useLinkRevocation() {
  const { userId, organizationId } = useWorkspaceIdentity();
  const { revoke: revokeLink, ready } = useShareActions();

  const identity = `${userId ?? ""}\u0000${organizationId ?? ""}`;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const inFlight = useRef(new Set<string>());
  const [revoking, setRevoking] = useState<ReadonlySet<string>>(() => new Set());
  const [notice, setNotice] = useState<PublicLinksNotice | null>(null);

  // Another user or workspace: nothing from the previous one carries over.
  useEffect(() => {
    inFlight.current = new Set();
    setRevoking(new Set());
    setNotice(null);
  }, [identity]);

  const revoke = useCallback(async (id: string) => {
    if (inFlight.current.has(id)) return;
    const owner = identityRef.current;
    const pending = inFlight.current;
    pending.add(id);
    setRevoking(new Set(pending));
    setNotice(null);
    const current = () => mounted.current && identityRef.current === owner;
    try {
      await revokeLink(id);
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiError && error.status === 404) {
        // Already revoked, or no longer ours to revoke. The action already
        // dropped the row (so focus moves on as for a revoke) and refetches.
        setNotice({ tone: "info", text: "That link had already stopped working, or you can no longer revoke it. The list is refreshed." });
      } else {
        const reason = error instanceof Error && error.message ? ` ${error.message}` : "";
        setNotice({ tone: "error", text: `Couldn't revoke the link.${reason}` });
      }
    } finally {
      pending.delete(id);
      if (current()) setRevoking(new Set(pending));
    }
  }, [revokeLink]);

  return {
    canMutate: ready,
    revoking,
    revoke,
    notice,
    dismissNotice: useCallback(() => setNotice(null), []),
  };
}
