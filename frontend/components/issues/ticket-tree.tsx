"use client";

import { useEffect, useRef, type RefObject } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { Ticket, TicketLayout } from "@filestor/shared/issues";
import { BOARD_PRIORITY_LABELS } from "@/lib/board/filters";
import { Button } from "@/components/ui/button";
import { ReadFailure, issueHref } from "./controls";
import { NewTicket } from "./new-ticket";
import { TicketToolbar } from "./ticket-toolbar";
import { useTicketTree, type TicketTreeModel as Tree } from "./use-ticket-tree";

function TicketRow({ row, db, tree }: { row: Tree["rows"][number]; db: string; tree: Tree }) {
  const { done, canceled, total } = row.progress;
  const Chevron = row.open ? ChevronDown : ChevronRight;
  return <li className="flex min-w-0 items-center gap-1 py-2 pr-2 hover:bg-bg-hover">
    {row.indent > 0 && <span aria-hidden className="self-stretch border-r border-border"
      style={{ width: `min(${row.indent * 1.2}rem, 18%)`, background: "repeating-linear-gradient(90deg,transparent 0 calc(1.2rem - 1px),var(--color-border-subtle) calc(1.2rem - 1px) 1.2rem)" }} />}
    {row.toggle ? <button aria-expanded={row.open} aria-label={(row.open ? "Collapse " : "Expand ") + row.key}
      className="grid size-9 shrink-0 place-items-center rounded hover:bg-bg-selected max-md:size-11" onClick={() => tree.toggle(row.id)}>
      <Chevron aria-hidden size={16} />
    </button> : !tree.flat && <span className="w-9 shrink-0 max-md:w-11" />}
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
      <Link data-ticket={row.id} className="flex min-w-0 basis-full flex-wrap items-center gap-x-2 hover:underline md:flex-1"
        href={issueHref(db, row.id)} onClick={(event) => {
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey) tree.mark({ id: row.id,
            scroll: event.currentTarget.closest("[data-workspace-scroll]")?.scrollTop ?? 0 });
        }}>
        <span className="font-mono text-meta text-accent [overflow-wrap:anywhere]">{row.key}</span>
        <span className="font-medium [overflow-wrap:anywhere]">{row.title}</span>
      </Link>
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-meta text-text-secondary">
        {row.context && <span>Context</span>}{row.archivedAt && <span>Archived</span>}
        {!!total && <span title={`${done} done · ${canceled} canceled`} className="tabular-nums">
          {row.closed}/{total} closed <span className="text-text-muted">({done} done · {canceled} canceled)</span>
        </span>}
        <span className="capitalize">{row.type}</span>
        <span className="rounded bg-bg-selected px-2 py-1 text-text-on-selected">{row.stateName}</span>
        <span>{BOARD_PRIORITY_LABELS[row.priority]}</span>
        <span className="break-all">{row.unavailable ? "Unavailable · unassigned" : row.assigneeName ?? "Unassigned"}</span>
        {row.boardIssueCount !== undefined && <span className="min-w-16 text-right tabular-nums"
          title="Directly linked Board issues">Links · {row.boardIssueCount ?? "Unknown"}</span>}
      </div>
    </div>
  </li>;
}

export function TicketTree({ db, layout, parent, writable }: {
  db: string; layout: TicketLayout; parent: Ticket; writable: boolean;
}) {
  const tree = useTicketTree(db, layout, parent);
  const heading = useRef<HTMLHeadingElement>(null);
  return <section className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center gap-3">
      <h2 ref={heading} tabIndex={-1} className="mr-auto text-h2">Sub-issues
        {tree.matches !== undefined && <span className="ml-2 text-control text-text-muted">{tree.matches}</span>}
      </h2>
      {!!parent.progress.total && <span>{parent.progress.done + parent.progress.canceled}/{parent.progress.total} closed · {parent.progress.done} done · {parent.progress.canceled} canceled</span>}
      {writable && <NewTicket tree={tree} child />}
    </div>
    <TicketToolbar tree={tree} layout={layout} />
    <TicketResults db={db} tree={tree} heading={heading} child />
  </section>;
}

export function TicketResults({ db, tree, heading, child }: {
  db: string; tree: Tree; heading: RefObject<HTMLHeadingElement | null>; child?: boolean;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!tree.restore || tree.loading || !heading.current) return;
    const container = heading.current.closest("[data-workspace-scroll]");
    const row = Array.from(list.current?.querySelectorAll<HTMLAnchorElement>("[data-ticket]") ?? [])
      .find((item) => item.dataset.ticket === tree.restore?.id);
    if (container) container.scrollTop = tree.restore.scroll;
    (row ?? heading.current).focus({ preventScroll: !!row });
    tree.mark();
  }, [tree]);
  return <div className="min-w-0 space-y-3">
    {tree.created && <p role="status">Created <Link className="text-accent underline" href={issueHref(db, tree.created.id)}>{tree.created.key}</Link></p>}
    {tree.failed ? <ReadFailure retry={tree.retry} /> : tree.loading ? <p role="status">Loading issues…</p>
      : <>
        {tree.countsIncomplete && <p role="status" className="text-control">Some Board counts are unavailable.{" "}
          <Button size="sm" disabled={tree.paging} onClick={tree.retry}>Retry counts</Button>
        </p>}
        <ul ref={list} className="divide-y divide-border border-y border-border">
          {tree.rows.map((row) => <TicketRow key={row.id} db={db} row={row} tree={tree} />)}
        </ul>
        {!tree.matches && <p>{tree.filtered ? "No matching issues." : child ? "No sub-issues yet." : "No issues yet."}</p>}
        {tree.pageError && <ReadFailure retry={tree.retry} />}
        {tree.more && !tree.pageError && <Button onClick={tree.loadMore} disabled={tree.paging}>{tree.paging ? "Loading…" : "Load more issues"}</Button>}
      </>}
  </div>;
}
