"use client";

import { useMemo, useState } from "react";
import { ApiError } from "@/lib/api-error";
import { copyToClipboard } from "@/lib/clipboard";
import {
  useActiveShareLinks,
  useShareActions,
  useShareLinksForPath,
  type PublicLinkQueryStatus,
} from "@/lib/hooks";
import { useLinkSession, useMountedRef, useRowCommand, type RowNotice } from "./use-link-session";

/** 7 days: the Share link tab's default expiry (§ 5.6). */
export const DEFAULT_SHARE_EXPIRY = 604_800;

export interface ShareLinkRow {
  id: string;
  tokenPrefix: string;
  expiresAt: string | null;
  accessCount: number;
  createdByYou: boolean;
  /** The link's creator and workspace managers may revoke it. */
  canRevoke: boolean;
}

export interface ShareLinkTabModel {
  /** `manage`: an editor's view of every link on the file; `own`: someone
   *  who cannot write sees only their own links, to revoke them; `pending`
   *  until the workspace role is known. */
  mode: "manage" | "own" | "pending";
  status: PublicLinkQueryStatus;
  /** The list shown is an earlier read whose refresh failed. */
  stale: boolean;
  links: ShareLinkRow[];
  retry: () => void;
  /** Creating needs write access, R2/S3 storage and a resolved identity. */
  canCreate: boolean;
  agentStorage: boolean;
  expiry: number | null;
  setExpiry: (value: number | null) => void;
  creating: boolean;
  create: () => Promise<void>;
  /** The new link, shown once: its URL is never listed again. */
  created: { id: string; url: string } | null;
  copied: boolean;
  copyFailed: boolean;
  copyCreated: () => Promise<void>;
  createError: { message: string; providerUnsupported: boolean } | null;
  revoking: ReadonlySet<string>;
  revoke: (id: string) => Promise<void>;
  canMutate: boolean;
  notice: RowNotice | null;
  dismissNotice: () => void;
}

/**
 * The Share link tab of the Share & publish dialog (docs/design/ui-refresh.md
 * § 5.6): an editor's list of every download link on the file, with Revoke
 * for the link's creator and managers, and creation with expiry; someone who
 * cannot write (a viewer, or a creator since demoted) sees only their own
 * active links, from the billing-exempt own list, with Revoke. Pages
 * published on the same note are `page` links and never listed here.
 */
export function useShareLinkTab(path: string | null, active: boolean): ShareLinkTabModel {
  const session = useLinkSession(path);
  const { userId, roleResolved, canEdit, isManager, agentStorage } = session;
  const actions = useShareActions();
  const forPath = useShareLinksForPath(active && roleResolved && canEdit ? path : null);
  const mine = useActiveShareLinks(active && roleResolved && !canEdit ? "mine" : null);
  const source = canEdit ? forPath : mine;
  const mounted = useMountedRef();

  const [expiry, setExpiry] = useState<number | null>(DEFAULT_SHARE_EXPIRY);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ id: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [createError, setCreateError] = useState<ShareLinkTabModel["createError"]>(null);

  const links = useMemo<ShareLinkRow[]>(
    () => source.links
      .filter((link) => link.filePath === path && link.kind === "download")
      .map((link) => ({
        id: link.id,
        tokenPrefix: link.tokenPrefix,
        expiresAt: link.expiresAt,
        accessCount: link.accessCount,
        createdByYou: link.createdByUserId === userId,
        canRevoke: link.createdByUserId === userId || isManager,
      })),
    [source.links, path, userId, isManager],
  );

  // A revoked link's one-time URL no longer works: stop showing it (also when
  // the link was already gone, 404). A failed revoke keeps it.
  const forgetCreated = (id: string) => setCreated((shown) => (shown?.id === id ? null : shown));
  const command = useRowCommand(async (id) => {
    try {
      await actions.revoke(id);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) forgetCreated(id);
      throw error;
    }
    forgetCreated(id);
  }, "Couldn't revoke the link.");

  const create = async () => {
    if (!path || creating || !actions.ready || !canEdit || agentStorage) return;
    setCreating(true);
    setCreateError(null);
    setCopied(false);
    setCopyFailed(false);
    try {
      const link = await actions.create(path, expiry);
      if (!mounted.current) return;
      if (link.url) {
        setCreated({ id: link.id, url: link.url });
        // Copy at once: the URL is shown only now. Claim "Copied" only if it
        // worked — after the await the browser may refuse the write.
        const ok = await copyToClipboard(link.url);
        if (!mounted.current) return;
        setCopied(ok);
        setCopyFailed(!ok);
      }
    } catch (error) {
      if (!mounted.current) return;
      setCreateError({
        message: error instanceof Error ? error.message : "Couldn't create the link.",
        providerUnsupported: error instanceof ApiError && error.code === "PROVIDER_UNSUPPORTED",
      });
    } finally {
      if (mounted.current) setCreating(false);
    }
  };

  const copyCreated = async () => {
    if (!created) return;
    const ok = await copyToClipboard(created.url);
    if (!mounted.current) return;
    setCopied(ok);
    setCopyFailed(!ok);
  };

  return {
    mode: !roleResolved ? "pending" : canEdit ? "manage" : "own",
    status: !roleResolved ? "loading" : source.status,
    stale: source.status === "ready" && source.error !== null,
    links,
    retry: source.refetch,
    canCreate: canEdit && !agentStorage && actions.ready,
    agentStorage,
    expiry,
    setExpiry,
    creating,
    create,
    created,
    copied,
    copyFailed,
    copyCreated,
    createError,
    revoking: command.pending,
    revoke: command.start,
    canMutate: actions.ready,
    notice: command.notice,
    dismissNotice: command.dismissNotice,
  };
}
