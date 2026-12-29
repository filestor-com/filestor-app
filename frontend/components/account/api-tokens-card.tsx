"use client";

import { KeyRound } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { tokenTimestamp } from "@/lib/api-token-ui";
import { API_TOKENS_ANCHOR } from "@/lib/settings-sections";
import { useApiTokens, type ApiTokenOwner } from "./use-api-tokens";
import { ApiTokenRowActions } from "./api-token-row-actions";
import { ApiTokenDraft } from "./api-token-draft";

/**
 * A full-page arrival at `#api-tokens` (the review and approval pages' return
 * link) finds no target until the session-gated card renders, so reveal the
 * card and focus its heading once it mounts. Sections above it (password,
 * action approvals) load afterwards and push it down, and the browser does not
 * anchor a scroller still at its top. So while `settled` is false (the account
 * page's signal that those sections are still loading) the card is revealed
 * again whenever its position changes. Observation ends when they settle (after
 * one last reveal for the commit that renders them), when the user scrolls,
 * types or points, or when the card unmounts; it has no time limit.
 */
function useRevealOnArrival(card: RefObject<HTMLElement | null>, heading: RefObject<HTMLElement | null>, settled: boolean) {
  const arrival = useRef<{ settle: () => void } | null>(null);
  useLayoutEffect(() => {
    const element = card.current;
    if (!element || window.location.hash !== `#${API_TOKENS_ANCHOR}`) return;
    let top = Number.NaN;
    const reveal = () => {
      element.scrollIntoView?.({ block: "start" });
      top = element.getBoundingClientRect().top;
    };
    const revealIfMoved = () => { if (element.getBoundingClientRect().top !== top) reveal(); };
    reveal();
    heading.current?.focus({ preventScroll: true });
    const container = element.parentElement;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(revealIfMoved);
    observer.observe(container);
    const userEvents = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    const stop = () => {
      observer.disconnect();
      arrival.current = null;
      for (const type of userEvents) window.removeEventListener(type, stop, true);
    };
    for (const type of userEvents) window.addEventListener(type, stop, { capture: true, passive: true });
    arrival.current = { settle: () => { revealIfMoved(); stop(); } };
    return stop;
  }, [card, heading]);
  // Declared after the arrival effect, so an already-settled page reveals once
  // and never observes.
  useLayoutEffect(() => {
    if (settled) arrival.current?.settle();
  }, [settled]);
}

function Timestamp({ value }: { value: string }) { return <time dateTime={value} title={value}>{tokenTimestamp(value)}</time>; }
/** `arrivalSettled`: false while sections above the card are still loading
 *  (see `useRevealOnArrival`); omitted, the page counts as settled. */
export function ApiTokensCard({ owner, arrivalSettled = true }: { owner: ApiTokenOwner; arrivalSettled?: boolean }) {
  const model = useApiTokens(owner);
  const cardHeading = useRef<HTMLHeadingElement>(null);
  const newPreviewButton = useRef<HTMLButtonElement>(null), restoreFocus = useRef(false);
  useEffect(() => {
    if (restoreFocus.current && !model.draft) { restoreFocus.current = false; newPreviewButton.current?.focus(); }
  }, [model.draft]);
  const card = useRef<HTMLElement>(null);
  useRevealOnArrival(card, cardHeading, arrivalSettled);
  return <section ref={card} id={API_TOKENS_ANCHOR} aria-label="API tokens" className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-6 py-4"><div className="flex items-center gap-2"><KeyRound size={14} /><h2 ref={cardHeading} tabIndex={-1} className="text-base font-semibold">API tokens</h2></div>
      <button ref={newPreviewButton} type="button" disabled={!model.prerequisiteReady || !!model.draft} onClick={model.openDraft}
        aria-describedby={model.previewBlockedReason ? "api-token-preview-blocked" : undefined}
        className="rounded-[var(--radius-button)] border border-border px-3 py-1.5 text-sm disabled:opacity-50">New token preview</button></header>
    <div className="grid gap-3 px-6 py-4 text-sm">
      {model.availability === "loading" && <p role="status">Loading API tokens…</p>}
      {/* One string, which the browser acceptance receipt classifies. */}
      {model.availability === "unavailable" && <p role="status">{"API tokens are turned off on this server. An operator enables them with FILESTOR_API_TOKENS_ENABLED."}</p>}
      {model.availability === "wrongOrigin" && model.appOrigin && <p role="status">
        API tokens are managed at {model.appOrigin}, and this page is open at another address.{" "}
        <a href={`${model.appOrigin}/settings/account#${API_TOKENS_ANCHOR}`} className="underline">Open this page at {model.appOrigin}</a>
      </p>}
      {model.availability === "loadError" && <p role="status">Couldn't load API tokens. The list may be incomplete.</p>}
      {model.availability !== "loading" && <button type="button" disabled={model.refreshing} className="w-fit underline disabled:opacity-50" onClick={model.refresh}>{model.refreshing ? "Refreshing…" : model.availability === "ready" ? "Refresh tokens" : "Retry"}</button>}
      {model.showMetadata && <>
        <p>Your token metadata across issuing workspaces. Token use still depends on current membership, permissions, account state and billing. Signing out does not revoke tokens.</p>
        {model.updatedAt > 0 && <p className="text-xs text-text-muted">Last loaded: <Timestamp value={new Date(model.updatedAt).toISOString()} /></p>}
        {model.staleMetadata && <p role="status">Showing the last loaded metadata. It may be outdated or incomplete; refresh to confirm the current state.</p>}
        {/* Why New token preview is disabled, naming the read (§ 5). */}
        {model.previewBlockedReason && <p id="api-token-preview-blocked" role="status" className={model.prerequisiteError ? undefined : "text-text-secondary"}>
          {model.previewBlockedReason}{model.prerequisiteError && " Existing token metadata remains visible."}</p>}
        {model.linkedAccountState === "empty" && <p>No linked sign-in accounts were reported. No verification method has been selected.</p>}
        {model.rows.length === 0 ? <p>{model.staleMetadata ? "No API tokens were in the last loaded result." : "No API tokens in this result."}</p> : <ul className="grid gap-3" aria-label="Your API tokens">{model.rows.map(row => <li key={row.id} className="min-w-0 rounded-[var(--radius-input)] border border-border-subtle p-4">
          <h3 className="break-words font-semibold">{row.name}</h3><p className="break-all text-xs text-text-muted">Public ID: {row.id}</p>
          <dl className="mt-2 grid gap-2 sm:grid-cols-[auto_1fr]">
            <dt className="text-text-muted">Workspace</dt><dd className="break-words">{model.workspaceName(row.organizationId)} ({row.organizationId})</dd>
            <dt className="text-text-muted">Permissions</dt><dd className="break-words">{row.scopes.length ? row.scopes.join(", ") : "No operation scopes"}</dd>
            <dt className="text-text-muted">Created</dt><dd><Timestamp value={row.createdAt} /></dd>
            <dt className="text-text-muted">Expires</dt><dd><Timestamp value={row.expiresAt} /></dd>
            <dt className="text-text-muted">Status</dt><dd>{row.status.label} <Timestamp value={row.status.at} /></dd>
            <dt className="text-text-muted">Last recorded use</dt><dd>{row.lastUsedAt ? <Timestamp value={row.lastUsedAt} /> : "No use recorded"}</dd>
          </dl>
          <ApiTokenRowActions row={row} model={model.rowActions.forRow(row)} restoreFocus={() => cardHeading.current?.focus()} />
        </li>)}</ul>}
        {model.hasMore && <button type="button" disabled={model.loadingMore || model.refreshing} onClick={model.loadMore} className="w-fit underline">{model.loadingMore ? "Loading more…" : "Load more tokens"}</button>}
      </>}
    </div>
    <ApiTokenDraft model={model} onClose={() => { restoreFocus.current = true; model.closeDraft(); }} />
  </section>;
}
