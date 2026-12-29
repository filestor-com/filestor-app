"use client";

import { useMemo, useState } from "react";
import { ApiError } from "@/lib/api-error";
import { copyToClipboard } from "@/lib/clipboard";
import { useLivePublishedPages, usePublishActions, type PublicLinkQueryStatus } from "@/lib/hooks";
import { useLinkSession, useMountedRef, useRowCommand, type RowNotice } from "./use-link-session";

export interface PublishedPageRow {
  id: string;
  prettyUrl: string | null;
  expiresAt: string | null;
  accessCount: number;
}

export interface PublishTabModel {
  status: PublicLinkQueryStatus;
  stale: boolean;
  retry: () => void;
  pages: PublishedPageRow[];
  /** Publishing needs write access, R2/S3 storage and a resolved identity. */
  canPublish: boolean;
  agentStorage: boolean;
  expiry: number | null;
  setExpiry: (value: number | null) => void;
  publishing: boolean;
  publish: () => Promise<void>;
  /** The page's secret `/p/<token>` link, shown once. */
  secretUrl: string | null;
  copied: string | null;
  copyFailed: boolean;
  copy: (url: string) => Promise<void>;
  publishError: { message: string; providerUnsupported: boolean } | null;
  unpublishing: ReadonlySet<string>;
  unpublish: (id: string) => Promise<void>;
  canMutate: boolean;
  notice: RowNotice | null;
  dismissNotice: () => void;
  /** The publishing handle (pretty URLs need one) and custom domain. */
  handle: string | null;
  customDomain: { name: string; active: boolean } | null;
}

/**
 * The Publish to web tab (§ 5.6): publish the note with an expiry, show its
 * secret link once, and list the note's live pages — from the shared
 * live-pages query (`useLivePublishedPages`, the user's own pages) — with
 * Unpublish, plus the handle and custom domain their URLs use. Someone who
 * cannot write sees and can unpublish their own pages only.
 */
export function usePublishTab(path: string | null, active: boolean): PublishTabModel {
  const { canEdit, agentStorage } = useLinkSession(path);
  const actions = usePublishActions();
  const live = useLivePublishedPages({ enabled: active && path !== null });
  const mounted = useMountedRef();
  // Published pages default to never expiring, as before.
  const [expiry, setExpiry] = useState<number | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [secretUrl, setSecretUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [publishError, setPublishError] = useState<PublishTabModel["publishError"]>(null);

  const pages = useMemo<PublishedPageRow[]>(
    () => live.pages
      .filter((page) => page.filePath === path)
      .map((page) => ({ id: page.id, prettyUrl: page.prettyUrl, expiresAt: page.expiresAt, accessCount: page.accessCount })),
    [live.pages, path],
  );

  const command = useRowCommand(async (id) => {
    await actions.revoke(id);
    if (mounted.current) setSecretUrl(null);
  }, "Couldn't unpublish the page.");

  const copy = async (url: string) => {
    const ok = await copyToClipboard(url);
    if (!mounted.current) return;
    setCopied(ok ? url : null);
    setCopyFailed(!ok);
  };

  const publish = async () => {
    if (!path || publishing || !actions.ready || !canEdit || agentStorage) return;
    setPublishing(true);
    setPublishError(null);
    setCopyFailed(false);
    try {
      const created = await actions.create(path, expiry);
      if (!mounted.current) return;
      setSecretUrl(created.url);
      // The durable pretty URL is the one people use; copy it at once.
      if (created.prettyUrl) await copy(created.prettyUrl);
    } catch (error) {
      if (!mounted.current) return;
      setPublishError({
        message: error instanceof Error ? error.message : "Couldn't publish the note.",
        providerUnsupported: error instanceof ApiError && error.code === "PROVIDER_UNSUPPORTED",
      });
    } finally {
      if (mounted.current) setPublishing(false);
    }
  };

  const profile = live.profile;
  return {
    status: live.status,
    stale: live.status === "ready" && live.error !== null,
    retry: live.refetch,
    pages,
    canPublish: canEdit && !agentStorage && actions.ready,
    agentStorage,
    expiry,
    setExpiry,
    publishing,
    publish,
    secretUrl,
    copied,
    copyFailed,
    copy,
    publishError,
    unpublishing: command.pending,
    unpublish: command.start,
    canMutate: actions.ready,
    notice: command.notice,
    dismissNotice: command.dismissNotice,
    handle: profile?.slug ?? null,
    customDomain: profile?.customDomain ? { name: profile.customDomain, active: profile.customDomainRoutable } : null,
  };
}
