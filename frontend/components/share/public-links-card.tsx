"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Globe, Link2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useRemovalFocus } from "@/components/ui/use-removal-focus";
import { SHARE_QUERY_PARAM } from "@/lib/sharing-navigation";
import { formatDateTime } from "@/lib/format";
import { usePublicLinks, type PublicLinkRow } from "./use-public-links";

const KIND_LABEL: Record<PublicLinkRow["kind"], string> = {
  download: "Share link",
  page: "Published page",
};

function accessLabel(link: PublicLinkRow): string {
  const noun = link.kind === "page" ? "view" : "download";
  return `${link.accessCount} ${noun}${link.accessCount === 1 ? "" : "s"}`;
}

export function PublicLinksCard({ kind, othersOnly = false }: {
  kind: PublicLinkRow["kind"];
  othersOnly?: boolean;
}) {
  const model = usePublicLinks(kind, othersOnly);
  const pages = kind === "page";
  const Icon = pages ? Globe : Link2;
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const selectedId = useSearchParams()?.get(SHARE_QUERY_PARAM);
  const selectedRow = useRef<HTMLLIElement>(null);
  const selected = model.links.find(link => link.id === selectedId)?.id;
  // The list can arrive after navigation. Scroll once the target exists,
  // after the workspace header has focused the new page title.
  useEffect(() => {
    if (!selected) return;
    const frame = requestAnimationFrame(() => selectedRow.current?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [selected]);
  const [confirming, setConfirming] = useState<PublicLinkRow | null>(null);
  useRemovalFocus({
    ids: model.links.map((link) => link.id),
    listRef,
    selector: "button[data-revoke]",
    fallbackRef: headingRef,
  });

  const organization = model.scope === "organization";

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]"
    >
      <div className="border-b border-border-subtle px-6 py-4 max-md:px-4">
        <div className="flex items-center gap-2">
          <Icon size={14} className="text-text-secondary" aria-hidden />
          <h2 id={headingId} ref={headingRef} tabIndex={-1} className="text-base font-semibold focus:outline-none">
            {othersOnly ? "Other members’ pages" : pages ? "Active pages" : "Active links"}
          </h2>
        </div>
        <p className="mt-1 text-sm text-text-secondary">
          {othersOnly
            ? "Published pages from other and former members of this workspace."
            : organization
              ? `Active ${pages ? "published pages" : "share links"} in this workspace, including other and former members’ links.`
              : `Your active ${pages ? "published pages" : "share links"} in this workspace.`}{" "}
          Revoking a link stops new requests immediately, even while billing is lapsed.
        </p>
      </div>

      <div className="grid gap-3 px-6 py-4 max-md:px-4">
        {model.notice && (
          <ErrorBanner tone={model.notice.tone} onDismiss={model.dismissNotice}>
            {model.notice.text}
          </ErrorBanner>
        )}

        {model.noWorkspace ? (
          <p className="text-sm text-text-secondary">
            You&apos;re not in a workspace, so there are no links to list. Join or create one in{" "}
            <Link href="/settings/organization" className="font-medium text-accent underline underline-offset-2">
              Settings → Organization
            </Link>
            .
          </p>
        ) : model.status === "error" ? (
          <div className="flex flex-wrap items-center gap-3">
            <ErrorBanner className="min-w-0 flex-1">Couldn&apos;t load your links.</ErrorBanner>
            <Button size="sm" onClick={model.retry}>Retry</Button>
          </div>
        ) : model.status !== "ready" ? (
          <p role="status" className="text-sm text-text-secondary">Loading links…</p>
        ) : null}

        {!model.noWorkspace && model.stale && (
          <div className="flex flex-wrap items-center gap-3">
            <ErrorBanner className="min-w-0 flex-1">Couldn&apos;t refresh your links; this list may be out of date.</ErrorBanner>
            <Button size="sm" onClick={model.retry}>Retry</Button>
          </div>
        )}

        {model.noWorkspace || model.status !== "ready" ? null : model.links.length === 0 ? (
          <p role="status" className="text-sm text-text-secondary">{pages ? "No active pages." : "No active links."}</p>
        ) : (
          <ul ref={listRef} aria-labelledby={headingId} className="divide-y divide-border-subtle">
            {model.links.map((link) => {
              const busy = model.revoking.has(link.id);
              return (
                <li
                  key={link.id}
                  ref={link.id === selected ? selectedRow : undefined}
                  aria-current={link.id === selected || undefined}
                  className="flex scroll-mt-3 flex-wrap items-start gap-x-3 gap-y-2 py-3 aria-[current=true]:bg-bg-selected"
                >
                  <Icon size={14} className="mt-1 shrink-0 text-text-muted" aria-hidden />
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="text-sm font-medium text-text-primary [overflow-wrap:anywhere]">{link.filename}</p>
                    <p className="font-mono text-meta text-text-muted [overflow-wrap:anywhere]">{link.filePath}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-text-muted">
                      <Badge>{KIND_LABEL[link.kind]}</Badge>
                      {link.tokenPrefix && <span>Link {link.tokenPrefix}…</span>}
                      <span>
                        {link.expiresAt ? (
                          <>Expires <time dateTime={link.expiresAt}>{formatDateTime(link.expiresAt)}</time></>
                        ) : (
                          "Never expires"
                        )}
                      </span>
                      <span>{accessLabel(link)}</span>
                      {organization && <span>{link.createdByYou ? "Created by you" : "Created by another member"}</span>}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    data-revoke=""
                    data-row-id={link.id}
                    // aria-disabled, not disabled: the button keeps focus (the
                    // confirmation returns it here) while its revocation runs.
                    aria-disabled={busy || undefined}
                    aria-label={`${busy ? "Revoking" : "Revoke"} ${KIND_LABEL[link.kind].toLowerCase()} for ${link.filename}`}
                    onClick={() => {
                      if (!busy) setConfirming(link);
                    }}
                    className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                  >
                    {busy ? "Revoking…" : "Revoke"}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={confirming !== null}
        title={confirming?.kind === "page" ? "Revoke published page" : "Revoke share link"}
        message={`Revoke the ${confirming ? KIND_LABEL[confirming.kind].toLowerCase() : "link"} for “${confirming?.filename ?? ""}”? It stops working at once and can't be restored.`}
        confirmLabel="Revoke"
        danger
        onConfirm={() => {
          const target = confirming;
          setConfirming(null);
          if (!target) return;
          void model.revoke(target.id);
        }}
        onCancel={() => setConfirming(null)}
      />
    </section>
  );
}
