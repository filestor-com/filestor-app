"use client";

import { useRef, useState } from "react";
import { Check, Copy, ExternalLink, Trash2 } from "lucide-react";
import { Button, iconButtonClasses } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useRemovalFocus } from "@/components/ui/use-removal-focus";
import { formatDateTime } from "@/lib/format";
import { copyTextToClipboard } from "@/lib/notes/clipboard";
import { PublicLinksCard } from "@/components/share/public-links-card";
import { usePublishedPageManagement } from "./use-published-page-management";

export function PublishedPages() {
  const {
    livePages, loading, fallback, showOtherMembers, pagesStale, refreshPages,
    revoke, revoking, canMutate, notice, dismissNotice,
  } = usePublishedPageManagement();
  const [copied, setCopied] = useState<string | null>(null);
  /** The page whose Unpublish confirmation is open. */
  const [unpublishing, setUnpublishing] = useState<{ id: string; filename: string } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // When the row holding focus goes — unpublished here, expired, or
  // unpublished elsewhere — focus moves to the row that took its place (else
  // the previous one, else the section heading) rather than the document. A
  // failed revoke keeps the row, and focus stays on its button.
  useRemovalFocus({
    ids: livePages.map((page) => page.id),
    listRef,
    selector: "button[data-unpublish]",
    fallbackRef: headingRef,
  });

  const copy = (text: string, id: string) => {
    if (copyTextToClipboard(text)) {
      setCopied(id);
      setTimeout(() => setCopied(null), 1500);
    }
  };

  if (loading) return <p role="status">Loading published pages…</p>;
  if (fallback) return (
    <>
      {fallback === "publish" && (
        <div className="flex items-center gap-2">
          <ErrorBanner>Couldn&apos;t load page addresses. You can still revoke pages below.</ErrorBanner>
          <Button size="sm" onClick={refreshPages}>Retry</Button>
        </div>
      )}
      <PublicLinksCard kind="page" />
    </>
  );

  return (
    <>
      <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-4">
        <h2 ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-text-primary focus:outline-none">
          Your pages
        </h2>
        {notice && <ErrorBanner tone={notice.tone} onDismiss={dismissNotice}>{notice.text}</ErrorBanner>}
        {pagesStale && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <ErrorBanner className="min-w-0 flex-1 basis-44">
              Couldn&apos;t refresh your published pages; the links below may be out of date.
            </ErrorBanner>
            <Button size="sm" onClick={refreshPages}>Retry</Button>
          </div>
        )}
        {livePages.length === 0 ? (
          <p className="mt-2 text-xs text-text-muted">
            You have no live pages. Open a note and choose Publish.
          </p>
        ) : (
          <ul ref={listRef} className="mt-3 divide-y divide-border">
            {livePages.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <div className="min-w-0 flex-1 basis-44">
                  <div className="truncate text-text-primary">{p.filename}</div>
                  {p.prettyUrl && <div className="truncate text-xs text-text-muted">{p.prettyUrl}</div>}
                  <div className="font-mono text-meta text-text-muted [overflow-wrap:anywhere]">{p.filePath}</div>
                  <div className="flex flex-wrap gap-x-2 text-meta text-text-muted">
                    <span>{p.accessCount} {p.accessCount === 1 ? "view" : "views"}</span>
                    {p.expiresAt
                      ? <span>Expires <time dateTime={p.expiresAt}>{formatDateTime(p.expiresAt)}</time></span>
                      : <span>Never expires</span>}
                  </div>
                </div>
                {p.prettyUrl && (
                  <>
                    <IconButton
                      aria-label="Copy link"
                      icon={copied === p.id ? <Check size={14} /> : <Copy size={14} />}
                      onClick={() => void copy(p.prettyUrl!, p.id)}
                    />
                    <a
                      href={p.prettyUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Open page"
                      className={iconButtonClasses()}
                    >
                      <ExternalLink size={14} aria-hidden />
                    </a>
                  </>
                )}
                <IconButton
                  aria-label="Unpublish"
                  icon={<Trash2 size={14} />}
                  data-unpublish
                  data-row-id={p.id}
                  // aria-disabled, not disabled: the button keeps focus (the
                  // confirm dialog returns it here) while its revoke runs.
                  aria-disabled={revoking.has(p.id) || !canMutate || undefined}
                  onClick={() => {
                    if (!revoking.has(p.id) && canMutate) setUnpublishing({ id: p.id, filename: p.filename });
                  }}
                  className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      {showOtherMembers && <PublicLinksCard kind="page" othersOnly />}
      <ConfirmDialog
        open={unpublishing !== null}
        title="Unpublish page"
        message={`Unpublish “${unpublishing?.filename ?? ""}”? This ends one page. Publishing again can reuse its public address.`}
        confirmLabel="Unpublish"
        danger
        onConfirm={() => {
          const target = unpublishing;
          setUnpublishing(null);
          if (!target) return;
          void revoke(target.id);
        }}
        onCancel={() => setUnpublishing(null)}
      />
    </>
  );
}
