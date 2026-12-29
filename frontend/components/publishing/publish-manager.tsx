"use client";

import { type CSSProperties, useRef, useState } from "react";
import { Check, Copy, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import type { PublishTemplate } from "@/lib/api";
import { Button, iconButtonClasses } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import Link from "next/link";
import { touchTarget } from "@/components/ui/styles";
import { PageHeader } from "@/components/shell/page-header";
import { useRemovalFocus } from "@/components/ui/use-removal-focus";
import { usePublishManagement, usePublishingIdentity } from "./use-publish-management";
import { copyTextToClipboard } from "@/lib/notes/clipboard";

const THEMES: PublishTemplate["theme"][] = ["minimal", "docs", "blog", "book", "hugo-book", "magazine", "card"];
const THEME_LABELS: Record<PublishTemplate["theme"], string> = {
  minimal: "Minimal",
  docs: "Docs",
  blog: "Blog",
  book: "Book",
  "hugo-book": "Hugo Book",
  magazine: "Magazine",
  card: "Card",
};
const SCHEMES: PublishTemplate["colorScheme"][] = ["auto", "light", "dark"];
const FONTS: PublishTemplate["font"][] = ["sans", "serif"];

/**
 * Publish manager (Settings → Publishing, docs/design/ui-refresh.md § 5.7):
 * edit the publishing handle, custom domain and site-wide template, and
 * manage every published page (links, view counts, revoke). Publishing a
 * *specific* note still happens via the per-note PublishDialog ("Publish to
 * web").
 *
 * Keyed by the publishing identity (user and active workspace), so a change
 * of identity remounts it with a fresh load.
 */
export function PublishManager() {
  const identity = usePublishingIdentity();
  return <PublishManagerPanel key={identity} />;
}

function PublishManagerPanel() {
  const {
    loading, slug, slugInput, setSlugInput, customDomain, customDomainVerifiedAt, customDomainInput,
    setCustomDomainInput, verificationRecord, verificationValue, customDomainCnameTarget,
    customDomainRoutingStatus, customDomainSslStatus, customDomainRoutingError, template, msg,
    siteTitleInput, setSiteTitleInput, saveSiteTitle,
    domainBusy, saveSlug, patch, saveCustomDomain, verifyCustomDomain, refreshCustomDomainRouting,
    revoke, revoking, livePages, domainStatus, noWorkspace, pagesStale, refreshPages, canMutate
  } = usePublishManagement();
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

  if (noWorkspace) {
    return (
      <div className="flex max-w-3xl flex-col gap-6">
        <PageHeader title="Publishing" />
        <p className="text-sm text-text-secondary">
          You&apos;re not in a workspace, so publishing settings aren&apos;t available. Join or create one in{" "}
          <Link href="/settings/organization" className="font-medium text-accent underline underline-offset-2">
            Settings → Organization
          </Link>
          .
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex min-h-48 items-center justify-center">
        <div className="text-text-secondary">Loading publishing settings...</div>
      </div>
    );
  }

  const domainBadge = domainStatus ? {
    active: { label: "Active", className: "bg-green-500/10 text-green-600" },
    routing: { label: "Routing pending", className: "bg-amber-500/10 text-amber-600" },
    verification: { label: "TXT pending", className: "bg-amber-500/10 text-amber-600" },
  }[domainStatus] : null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <PageHeader
          title="Publishing"
          meta="Manage your public handle, the site-wide look of your published notes, and your live pages."
        />
        {/* Always rendered (and never display:none), so saves and failures
            are announced when the message appears. */}
        <p role="status" className="mt-2 text-xs text-accent">{msg}</p>
      </div>

      {/* Handle */}
      <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-4">
        <h2 className="text-sm font-semibold text-text-primary">Handle</h2>
        <p className="mt-1 break-words text-xs text-text-muted">
          Your pretty URLs look like <code>/publish/{slug || "your-handle"}/&lt;note&gt;</code>.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Input
            aria-label="Handle"
            fieldSize="sm"
            value={slugInput}
            onChange={(e) => setSlugInput(e.target.value)}
            placeholder="your-handle"
            containerClassName="w-full sm:w-56"
            className="w-full"
          />
          <Button
            variant="primary"
            size="sm"
            onClick={() => void saveSlug()}
            disabled={!canMutate || !slugInput.trim() || slugInput.trim() === slug}
          >
            Save handle
          </Button>
        </div>
      </section>

      {/* Custom domain */}
      <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-text-primary">Custom domain</h2>
            <p className="mt-1 break-words text-xs text-text-muted">
              Verified domains publish at <code>https://{customDomain || "www.example.com"}/&lt;note&gt;</code>.
            </p>
          </div>
          {customDomain && (
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${domainBadge?.className ?? ""}`}>
              {domainBadge?.label}
            </span>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Input
            aria-label="Custom domain"
            fieldSize="sm"
            value={customDomainInput}
            onChange={(e) => setCustomDomainInput(e.target.value)}
            placeholder="www.example.com"
            containerClassName="w-full sm:w-72"
            className="w-full"
          />
          <Button
            variant="primary"
            size="sm"
            onClick={() => void saveCustomDomain()}
            disabled={!canMutate || domainBusy !== null || customDomainInput.trim() === (customDomain ?? "")}
          >
            {domainBusy === "save" ? "Saving..." : "Save domain"}
          </Button>
          {customDomain && (
            <Button size="sm" onClick={() => void saveCustomDomain(null)} disabled={!canMutate || domainBusy !== null}>
              Clear
            </Button>
          )}
        </div>
        {customDomain && !customDomainVerifiedAt && verificationRecord && verificationValue && (
          <div className="mt-4 rounded-[var(--radius-panel)] border border-border-subtle bg-bg-primary p-3">
            <p className="text-xs font-medium text-text-secondary">Add this DNS TXT record, then verify.</p>
            <div className="mt-2 grid gap-2 text-xs sm:grid-cols-[72px_minmax(0,1fr)]">
              <span className="text-text-muted">Name</span>
              <code className="min-w-0 overflow-x-auto rounded bg-bg-secondary px-2 py-1 text-text-secondary">{verificationRecord}</code>
              <span className="text-text-muted">Value</span>
              <code className="min-w-0 overflow-x-auto rounded bg-bg-secondary px-2 py-1 text-text-secondary">{verificationValue}</code>
            </div>
            <Button size="sm" className="mt-3" onClick={() => void verifyCustomDomain()} disabled={!canMutate || domainBusy !== null}>
              {domainBusy === "verify" ? "Checking..." : "Verify DNS"}
            </Button>
          </div>
        )}
        {customDomain && customDomainCnameTarget && (
          <div className="mt-4 rounded-[var(--radius-panel)] border border-border-subtle bg-bg-primary p-3">
            <p className="text-xs font-medium text-text-secondary">
              Point this domain to Filestor with a DNS CNAME record.
            </p>
            <div className="mt-2 grid gap-2 text-xs sm:grid-cols-[72px_minmax(0,1fr)]">
              <span className="text-text-muted">Type</span>
              <code className="min-w-0 overflow-x-auto rounded bg-bg-secondary px-2 py-1 text-text-secondary">CNAME</code>
              <span className="text-text-muted">Name</span>
              <code className="min-w-0 overflow-x-auto rounded bg-bg-secondary px-2 py-1 text-text-secondary">{customDomain}</code>
              <span className="text-text-muted">Target</span>
              <code className="min-w-0 overflow-x-auto rounded bg-bg-secondary px-2 py-1 text-text-secondary">{customDomainCnameTarget}</code>
            </div>
            {customDomainVerifiedAt && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => void refreshCustomDomainRouting()} disabled={!canMutate || domainBusy !== null}>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                  {domainBusy === "verify" ? "Checking..." : "Refresh status"}
                </Button>
                {(customDomainRoutingStatus || customDomainSslStatus) && (
                  <span className="text-xs text-text-muted">
                    Host {customDomainRoutingStatus ?? "pending"} / SSL {customDomainSslStatus ?? "pending"}
                  </span>
                )}
              </div>
            )}
            {customDomainRoutingError && (
              <p className="mt-2 text-xs text-red-600">{customDomainRoutingError}</p>
            )}
          </div>
        )}
      </section>

      {/* Template */}
      <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-4">
        <h2 className="text-sm font-semibold text-text-primary">Site template</h2>
        <p className="mt-1 text-xs text-text-muted">Applies to every page you publish.</p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Select
            label="Theme"
            fieldSize="sm"
            value={template.theme}
            onChange={(e) => patch({ theme: e.target.value as PublishTemplate["theme"] })}
            className="w-full"
          >
            {THEMES.map((t) => (
              <option key={t} value={t}>
                {THEME_LABELS[t]}
              </option>
            ))}
          </Select>

          <Input
            label="Site title"
            fieldSize="sm"
            value={siteTitleInput}
            onChange={(e) => setSiteTitleInput(e.target.value)}
            onBlur={saveSiteTitle}
            placeholder="(note title)"
            className="w-full"
          />

          <label className="space-y-1">
            <span className="text-xs font-medium text-text-secondary">Accent</span>
            <span className="flex items-center gap-2">
              <input
                type="color"
                value={template.accent ?? "#0067c0"}
                onChange={(e) => patch({ accent: e.target.value })}
                className={`h-8 w-12 rounded border border-border bg-bg-primary ${touchTarget}`}
              />
              {template.accent && (
                <Button variant="ghost" size="sm" onClick={() => patch({ accent: null })}>
                  Reset
                </Button>
              )}
            </span>
          </label>

          <Select
            label="Font"
            fieldSize="sm"
            value={template.font}
            onChange={(e) => patch({ font: e.target.value as PublishTemplate["font"] })}
            className="w-full"
          >
            {FONTS.map((f) => (
              <option key={f} value={f}>
                {f === "sans" ? "Sans-serif" : "Serif"}
              </option>
            ))}
          </Select>

          <Select
            label="Default color scheme"
            fieldSize="sm"
            value={template.colorScheme}
            onChange={(e) => patch({ colorScheme: e.target.value as PublishTemplate["colorScheme"] })}
            className="w-full"
          >
            {SCHEMES.map((s) => (
              <option key={s} value={s}>
                {s[0].toUpperCase() + s.slice(1)}
              </option>
            ))}
          </Select>

          <Switch
            label="Show “Published with Filestor” footer"
            checked={template.showFooter}
            onCheckedChange={(showFooter) => patch({ showFooter })}
            containerClassName="self-end pb-1"
          />
        </div>

        {/* Preview — a representative miniature of the chosen theme. */}
        <div className="mt-4">
          <span className="text-xs font-medium text-text-secondary">Preview</span>
          <div
            className={`mt-1 rounded-[var(--radius-panel)] border border-border p-4 ${
              template.theme === "card" || template.theme === "hugo-book" ? "bg-bg-secondary" : "bg-bg-primary"
            }`}
            style={{
              ...(template.accent ? ({ "--color-accent": template.accent } as CSSProperties) : {}),
              ...(template.font === "serif" ? { fontFamily: 'Georgia, "Times New Roman", serif' } : {}),
            }}
          >
            <div
              className={
                template.theme === "card"
                  ? "rounded-[var(--radius-panel)] border border-border bg-bg-primary p-3 shadow-sm"
                  : ""
              }
            >
              {template.siteTitle && (template.theme === "docs" || template.theme === "hugo-book") && (
                <div className="mb-2 border-b border-border pb-2 text-xs font-semibold text-accent">{template.siteTitle}</div>
              )}
              <div
                className={`text-text-primary ${
                  template.theme === "blog" || template.theme === "book" ? "text-center " : ""
                }${
                  template.theme === "blog" || template.theme === "magazine" ? "text-lg font-bold" : "text-base font-semibold"
                }${
                  template.theme === "magazine"
                    ? " border-b-2 border-accent pb-1"
                    : template.theme === "hugo-book"
                      ? " border-l-2 border-accent pl-2"
                      : ""
                }`}
              >
                {template.siteTitle || "Example note"}
              </div>
              {template.theme === "hugo-book" && (
                <div className="mt-2 grid grid-cols-[72px_minmax(0,1fr)] gap-3 text-[11px]">
                  <div className="border-r border-border pr-2 text-text-muted">Pages</div>
                  <div className="space-y-1">
                    <div className="h-1.5 w-24 rounded bg-border" />
                    <div className="h-1.5 w-16 rounded bg-border" />
                  </div>
                </div>
              )}
              <p className="mt-2 text-sm text-text-secondary">A paragraph of body text with an <span className="text-accent">accent link</span>.</p>
              {template.showFooter && <div className="mt-3 border-t border-border pt-2 text-[11px] text-text-muted">Published with Filestor.</div>}
            </div>
          </div>
        </div>
      </section>

      {/* Live pages */}
      <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-4">
        <h2 ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-text-primary focus:outline-none">
          Published pages
        </h2>
        {pagesStale && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <ErrorBanner className="min-w-0 flex-1">
              Couldn&apos;t refresh your published pages; the links below may be out of date.
            </ErrorBanner>
            <Button size="sm" onClick={refreshPages}>Retry</Button>
          </div>
        )}
        {livePages.length === 0 ? (
          <p className="mt-2 text-xs text-text-muted">
            You have no live pages. Publish a note from its “Publish to web” menu in the Notes view.
          </p>
        ) : (
          <ul ref={listRef} className="mt-3 divide-y divide-border">
            {livePages.map((p) => (
              <li key={p.id} className="flex items-center gap-2 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-text-primary">{p.filename}</div>
                  {p.prettyUrl && <div className="truncate text-xs text-text-muted">{p.prettyUrl}</div>}
                  <div className="text-xs text-text-muted">{p.accessCount} views</div>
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
    </div>
  );
}
