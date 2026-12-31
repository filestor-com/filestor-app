"use client";

import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { Copy, Globe, Link2 } from "lucide-react";
import { PUBLIC_LINK_EXPIRY_OPTIONS } from "@filestor/shared/public-links";
import { AccessDialog } from "@/components/access-dialog";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Select } from "@/components/ui/select";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useRemovalFocus } from "@/components/ui/use-removal-focus";
import { useAppSession } from "@/lib/auth-client";
import { formatDateTime } from "@/lib/format";
import { providerName } from "@/lib/folder-meta";
import { isNoteFileName } from "@/lib/search-results";
import { useAccessTab, type AccessTabModel } from "./use-access-tab";
import { usePublishTab, type PublishTabModel } from "./use-publish-tab";
import { useShareLinkTab, type ShareLinkTabModel } from "./use-share-link-tab";

export type SharePublishTab = "share" | "publish" | "access";

const expiryValue = (value: number | null) => (value === null ? "never" : String(value));
const parseExpiry = (value: string) => (value === "never" ? null : Number(value));

function ExpirySelect({ id, value, onChange, disabled }: { id: string; value: number | null; onChange: (value: number | null) => void; disabled?: boolean }) {
  return (
    <Select
      id={id}
      label="Link expires"
      containerClassName="min-w-[10rem] flex-1"
      fieldSize="sm"
      className="w-full"
      value={expiryValue(value)}
      disabled={disabled}
      onChange={(event) => onChange(parseExpiry(event.target.value))}
    >
      {PUBLIC_LINK_EXPIRY_OPTIONS.map((option) => (
        <option key={option.label} value={expiryValue(option.value)}>{option.label}</option>
      ))}
    </Select>
  );
}

function expiryText(expiresAt: string | null) {
  return expiresAt ? <>Expires <time dateTime={expiresAt}>{formatDateTime(expiresAt)}</time></> : "Never expires";
}

/** A one-time URL with Copy: shown once, never listed again. */
function OnceBox({ label, url, copied, onCopy, children }: { label: string; url: string; copied: boolean; onCopy: () => void; children?: ReactNode }) {
  const inputId = useId();
  return (
    <div className="rounded-[var(--radius-input)] border border-accent bg-accent-soft px-3 py-2">
      <label htmlFor={inputId} className="text-meta font-medium text-text-primary">{label}</label>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input
          id={inputId}
          readOnly
          value={url}
          onFocus={(event) => event.currentTarget.select()}
          className="min-w-0 flex-1 basis-48 rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1 font-mono text-meta text-text-primary max-md:min-h-11"
        />
        <Button size="sm" onClick={onCopy}>
          <Copy size={14} aria-hidden /> {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {children}
    </div>
  );
}

function ListState({ status, stale, retry, loading, failed }: { status: string; stale: boolean; retry: () => void; loading: string; failed: string }) {
  if (status === "error") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <ErrorBanner className="min-w-0 flex-1">{failed}</ErrorBanner>
        <Button size="sm" onClick={retry}>Retry</Button>
      </div>
    );
  }
  if (status !== "ready") return <p role="status" className="text-sm text-text-secondary">{loading}</p>;
  if (!stale) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ErrorBanner className="min-w-0 flex-1">Couldn&apos;t refresh this list; it may be out of date.</ErrorBanner>
      <Button size="sm" onClick={retry}>Retry</Button>
    </div>
  );
}

function SectionHeading({ headingRef, children }: { headingRef: RefObject<HTMLHeadingElement | null>; children: ReactNode }) {
  return (
    <h3 ref={headingRef} tabIndex={-1} className="text-meta font-medium uppercase tracking-wider text-text-muted focus:outline-none">
      {children}
    </h3>
  );
}

function ShareLinkPanel({ model, path }: { model: ShareLinkTabModel; path: string }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  useRemovalFocus({ ids: model.links.map((link) => link.id), listRef, selector: "button[data-revoke]", fallbackRef: headingRef });
  const filename = path.slice(path.lastIndexOf("/") + 1);

  return (
    <div className="grid gap-4">
      {model.agentStorage ? (
        <p className="text-sm text-text-secondary">
          Public links work on R2 and S3 storage. Files on an agent volume are reachable only to workspace members.
        </p>
      ) : model.mode === "pending" ? null : model.mode === "own" ? (
        <p className="text-sm text-text-secondary">
          Only editors can create links. Your own active links on this file are listed so you can revoke them.
        </p>
      ) : (
        <div className="grid gap-2 rounded-[var(--radius-input)] border border-border bg-bg-primary p-3">
          <div className="flex flex-wrap items-end gap-3">
            <ExpirySelect id="share-link-expiry" value={model.expiry} onChange={model.setExpiry} disabled={model.creating} />
            <Button variant="primary" size="sm" onClick={() => void model.create()} disabled={!model.canCreate || model.creating}>
              {model.creating ? "Creating…" : "Create link"}
            </Button>
          </div>
          <p className="text-meta text-text-muted">
            Anyone with the link can download the file until it expires. Renaming, moving or deleting the file ends its links.
            Replacing the contents keeps links active. Revoke them first if the new contents are private.
            The link is shown once — copy it now.
          </p>
        </div>
      )}

      {model.createError && (
        <ErrorBanner>
          {model.createError.message}
          {model.createError.providerUnsupported && (
            <span className="mt-1 block text-meta text-text-secondary">Public links work on R2 and S3 storage.</span>
          )}
        </ErrorBanner>
      )}

      {model.created && (
        <OnceBox label="New link — shown once" url={model.created.url} copied={model.copied} onCopy={() => void model.copyCreated()}>
          {model.copyFailed && (
            <p className="mt-1 text-meta text-text-primary">Couldn&apos;t copy automatically. Select the link and copy it before closing.</p>
          )}
        </OnceBox>
      )}

      <div className="grid gap-2">
        <SectionHeading headingRef={headingRef}>Active links</SectionHeading>
        {model.notice && <ErrorBanner tone={model.notice.tone} onDismiss={model.dismissNotice}>{model.notice.text}</ErrorBanner>}
        <ListState status={model.status} stale={model.stale} retry={model.retry} loading="Loading links…" failed="Couldn't load the links on this file." />
        {model.status === "ready" && (model.links.length === 0 ? (
          <p className="text-sm text-text-secondary">
            {model.mode === "own" ? "You have no active links on this file." : "No active links yet."}
          </p>
        ) : (
          <ul ref={listRef} className="divide-y divide-border-subtle rounded-[var(--radius-input)] border border-border-subtle">
            {model.links.map((link) => {
              const busy = model.revoking.has(link.id);
              return (
                <li key={link.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <Link2 size={14} className="shrink-0 text-text-muted" aria-hidden />
                  <div className="min-w-0 flex-1 basis-40 text-meta text-text-secondary">
                    <span className="font-mono text-text-primary">Link {link.tokenPrefix}…</span>
                    <span className="block">
                      {expiryText(link.expiresAt)} · {link.accessCount} download{link.accessCount === 1 ? "" : "s"}
                      {model.mode === "manage" && <> · {link.createdByYou ? "Created by you" : "Created by another member"}</>}
                    </span>
                  </div>
                  {link.canRevoke && (
                    <Button
                      size="sm"
                      data-revoke=""
                      data-row-id={link.id}
                      aria-disabled={busy || !model.canMutate || undefined}
                      aria-label={`${busy ? "Revoking" : "Revoke"} link ${link.tokenPrefix}`}
                      onClick={() => {
                        if (!busy && model.canMutate) setConfirming(link.id);
                      }}
                      className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                    >
                      {busy ? "Revoking…" : "Revoke"}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        ))}
      </div>

      <ConfirmDialog
        open={confirming !== null}
        title="Revoke share link"
        message={`Revoke this link to “${filename}”? It stops working at once and can't be restored.`}
        confirmLabel="Revoke"
        danger
        onConfirm={() => {
          const id = confirming;
          setConfirming(null);
          if (id) void model.revoke(id);
        }}
        onCancel={() => setConfirming(null)}
      />
    </div>
  );
}

function PublishPanel({ model, path }: { model: PublishTabModel; path: string }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  useRemovalFocus({ ids: model.pages.map((page) => page.id), listRef, selector: "button[data-unpublish]", fallbackRef: headingRef });
  const filename = path.slice(path.lastIndexOf("/") + 1);

  return (
    <div className="grid gap-4">
      {model.agentStorage ? (
        <p className="text-sm text-text-secondary">Publishing works on R2 and S3 storage. Notes on an agent volume can&apos;t be published.</p>
      ) : !model.canPublish && model.canMutate ? (
        <p className="text-sm text-text-secondary">Only editors can publish. Your own live pages of this note are listed so you can unpublish them.</p>
      ) : (
        <div className="grid gap-2 rounded-[var(--radius-input)] border border-border bg-bg-primary p-3">
          <div className="flex flex-wrap items-end gap-3">
            <ExpirySelect id="publish-expiry" value={model.expiry} onChange={model.setExpiry} disabled={model.publishing} />
            <Button variant="primary" size="sm" onClick={() => void model.publish()} disabled={!model.canPublish || model.publishing}>
              <Globe size={14} aria-hidden />
              {model.publishing ? "Publishing…" : "Publish"}
            </Button>
          </div>
          <p className="text-meta text-text-muted">
            Anyone with the link can read the note and open its linked attachments. Renaming, moving or deleting the note ends its pages.
            {" "}{model.expiry === null ? "This page has no expiry date. Choose a deadline for temporary access." : "This page expires after the selected period."}
            {" "}Later edits can appear on every live page. Republishing can reuse a previous public address.
          </p>
        </div>
      )}

      {model.publishError && (
        <ErrorBanner>
          {model.publishError.message}
          {model.publishError.providerUnsupported && (
            <span className="mt-1 block text-meta text-text-secondary">Publishing works on R2 and S3 storage.</span>
          )}
        </ErrorBanner>
      )}

      {model.secretUrl && (
        <OnceBox label="Secret link — shown once. It works even without your handle." url={model.secretUrl} copied={model.copied === model.secretUrl} onCopy={() => void model.copy(model.secretUrl!)}>
          {model.copyFailed && <p className="mt-1 text-meta text-text-primary">Couldn&apos;t copy automatically. Select the link and copy it.</p>}
        </OnceBox>
      )}

      <p className="text-meta text-text-secondary">
        {model.handle ? <>Pretty links use your handle <span className="font-mono">{model.handle}</span></> : "Set a handle to get pretty links"}
        {model.customDomain && <> and the custom domain <span className="font-mono">{model.customDomain.name}</span>{model.customDomain.active ? "" : " (not active yet)"}</>}
        . Change them in <Link href="/settings/publishing" className="font-medium text-accent underline underline-offset-2">Settings → Publishing</Link>.
      </p>

      <div className="grid gap-2">
        <SectionHeading headingRef={headingRef}>Your live pages</SectionHeading>
        {!model.agentStorage && (
          <p className="text-meta text-text-secondary">
            Other members may have published this note. Before adding private content, ask an owner or admin to check published pages under Notes and public links under Files.
          </p>
        )}
        {model.notice && <ErrorBanner tone={model.notice.tone} onDismiss={model.dismissNotice}>{model.notice.text}</ErrorBanner>}
        <ListState status={model.status} stale={model.stale} retry={model.retry} loading="Loading published pages…" failed="Couldn't load your published pages." />
        {model.status === "ready" && (model.pages.length === 0 ? (
          <p className="text-sm text-text-secondary">You have no live pages for this note.</p>
        ) : (
          <ul ref={listRef} className="divide-y divide-border-subtle rounded-[var(--radius-input)] border border-border-subtle">
            {model.pages.map((page) => {
              const busy = model.unpublishing.has(page.id);
              return (
                <li key={page.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
                  <Globe size={14} className="shrink-0 text-text-muted" aria-hidden />
                  <div className="min-w-0 flex-1 basis-40 text-meta text-text-secondary">
                    {page.prettyUrl ? (
                      <input
                        readOnly
                        aria-label="Page link"
                        value={page.prettyUrl}
                        onFocus={(event) => event.currentTarget.select()}
                        className="w-full min-w-0 rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1 font-mono text-meta text-text-primary max-md:min-h-11"
                      />
                    ) : (
                      <span className="text-text-primary">No pretty link until you set a handle</span>
                    )}
                    <span className="block">{expiryText(page.expiresAt)} · {page.accessCount} view{page.accessCount === 1 ? "" : "s"}</span>
                  </div>
                  {page.prettyUrl && (
                    <Button size="sm" aria-label="Copy link" onClick={() => void model.copy(page.prettyUrl!)}>
                      <Copy size={14} aria-hidden /> {model.copied === page.prettyUrl ? "Copied" : "Copy"}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    data-unpublish=""
                    data-row-id={page.id}
                    aria-disabled={busy || !model.canMutate || undefined}
                    onClick={() => {
                      if (!busy && model.canMutate) setConfirming(page.id);
                    }}
                    className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                  >
                    {busy ? "Unpublishing…" : "Unpublish"}
                  </Button>
                </li>
              );
            })}
          </ul>
        ))}
      </div>

      <ConfirmDialog
        open={confirming !== null}
        title="Unpublish page"
        message={`Unpublish “${filename}”? This ends one page. Publishing again can reuse its public address.`}
        confirmLabel="Unpublish"
        danger
        onConfirm={() => {
          const id = confirming;
          setConfirming(null);
          if (id) void model.unpublish(id);
        }}
        onCancel={() => setConfirming(null)}
      />
    </div>
  );
}

function AccessPanel({ model, path }: { model: AccessTabModel; path: string }) {
  const [managing, setManaging] = useState(false);
  const filename = path.slice(path.lastIndexOf("/") + 1);
  return (
    <div className="grid gap-3 text-sm text-text-secondary">
      {model.volume ? (
        <dl className="grid gap-1 rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary px-3 py-2 text-meta">
          <div><dt className="inline font-medium text-text-primary">Volume:</dt> <dd className="inline">{model.volume.name} · {providerName(model.volume.provider)}</dd></div>
          <div className="[overflow-wrap:anywhere]"><dt className="inline font-medium text-text-primary">Path:</dt> <dd className="inline font-mono">/{model.relativePath}</dd></div>
          {model.role && <div><dt className="inline font-medium text-text-primary">Your role:</dt> <dd className="inline capitalize">{model.role}</dd></div>}
        </dl>
      ) : (
        <p>This item isn&apos;t on a connected storage volume.</p>
      )}
      {model.volume && (
        <p>
          {model.volume.readMode === "open"
            ? "Every member of the workspace can open it."
            : "The volume is restricted: viewers open it only through a group grant; editors and above see everything."}
        </p>
      )}
      {model.isManager && model.volume && (
        <div className="grid gap-2">
          <h3 className="text-meta font-medium uppercase tracking-wider text-text-muted">Group grants</h3>
          <ListState status={model.grants.status} stale={model.grantsStale} retry={model.grants.refetch} loading="Loading group grants…" failed="Couldn't load group grants." />
          {model.grants.status === "ready" && (model.grants.groups.length === 0 ? (
            <p>No group grants cover this item.</p>
          ) : (
            <ul className="grid gap-1">
              {model.grants.groups.map((group) => (
                <li key={group.id} className="text-meta">
                  <span className="font-medium text-text-primary">{group.name}</span> · {group.memberCount} member{group.memberCount === 1 ? "" : "s"}
                  {" · "}{group.grantedPath ? <>through <span className="font-mono">/{group.grantedPath}</span></> : "whole volume"}
                </li>
              ))}
            </ul>
          ))}
          <div>
            <Button size="sm" onClick={() => setManaging(true)}>Manage access</Button>
          </div>
        </div>
      )}
      <p className="text-meta">Anyone with an active share link or published page can open it, without signing in.</p>
      {model.isManager && (
        <AccessDialog open={managing} onClose={() => setManaging(false)} path={path} label={filename} onSaved={model.grants.refetch} />
      )}
    </div>
  );
}

// showModal focuses the first button even with tabIndex=-1. Mark the
// intended tab before the native focus step can activate a different one.
function initialTabFocus(button: HTMLButtonElement | null) {
  if (button) button.autofocus = true;
}

function DialogBody({ path, note, initialTab }: { path: string; note: boolean; initialTab: SharePublishTab }) {
  const start = initialTab === "publish" && !note ? "share" : initialTab;
  const [tab, setTab] = useState<SharePublishTab>(start);
  const share = useShareLinkTab(path, true);
  const publish = usePublishTab(note ? path : null, note);
  // Group grants cost a request per group: only once Access is open.
  const access = useAccessTab(path, tab === "access");
  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value as SharePublishTab)}>
      <TabList aria-label="Share options" className="mb-4">
        <Tab value="share" ref={start === "share" ? initialTabFocus : undefined}>Share link</Tab>
        {note && <Tab value="publish" ref={start === "publish" ? initialTabFocus : undefined}>Publish to web</Tab>}
        <Tab value="access" ref={start === "access" ? initialTabFocus : undefined}>Access</Tab>
      </TabList>
      <TabPanel value="share"><ShareLinkPanel model={share} path={path} /></TabPanel>
      {note && <TabPanel value="publish"><PublishPanel model={publish} path={path} /></TabPanel>}
      <TabPanel value="access"><AccessPanel model={access} path={path} /></TabPanel>
    </Tabs>
  );
}

/**
 * The Share & publish dialog (docs/design/ui-refresh.md § 5.6): one dialog
 * for files and notes, with Share link and Access tabs, plus Publish to web
 * for notes. Its content is keyed by the signed-in user, workspace and path,
 * so another identity or item never sees the previous one's one-time links
 * or drafts. Focus returns to the invoker on close; Escape closes only the
 * innermost dialog.
 */
export function SharePublishDialog({
  open,
  onClose,
  path,
  note = false,
  initialTab = "share",
  onAfterClose,
}: {
  open: boolean;
  onClose: () => void;
  path: string | null;
  /** A Markdown note: adds the Publish to web tab. */
  note?: boolean;
  initialTab?: SharePublishTab;
  /** Where focus goes when the invoker no longer exists (a closed menu). */
  onAfterClose?: () => void;
}) {
  const { data } = useAppSession();
  const identity = `${data?.user?.id ?? ""}|${data?.session?.activeOrganizationId ?? ""}`;
  const name = path ? path.slice(path.lastIndexOf("/") + 1) : "";
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Share “${name}”`}
      className="max-w-xl"
      restoreFocus
      containKeys
      onAfterClose={onAfterClose}
    >
      {open && path && <DialogBody key={`${identity}|${path}|${initialTab}`} path={path} note={note} initialTab={initialTab} />}
      <div className="mt-4 flex justify-end">
        <Button onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  );
}

/** Notes are Markdown files (`.md`, `.markdown` — the rule search uses);
 *  they can also be published. */
export function isPublishableNote(path: string | null | undefined): boolean {
  return !!path && isNoteFileName(path);
}
