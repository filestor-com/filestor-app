"use client";

import { useState } from "react";
import Link from "next/link";
import { BOARD_SEARCH_MAX } from "@filestor/shared/boards";
import { TICKET_DELTA_LIMIT, type TicketLinks } from "@filestor/shared/issues";
import { Button } from "@/components/ui/button";
import { Feedback, ReadFailure, field, issueHref, panel } from "./controls";
import { useLinkPicker } from "./use-link-picker";
import { useLinkedTickets } from "./use-lineage";

function Picker({ board, current, close }: { board: string; current: TicketLinks; close: () => void }) {
  const model = useLinkPicker(board, current, close);
  const { directory, save, delta } = model;
  return <div className={panel} role="group" aria-label="Link issues">
    <fieldset disabled={save.busy || model.stale} className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {model.database && <span>{model.database.name} ({model.database.key})</span>}
        <input disabled={!model.database} autoFocus className={field + " flex-auto"} type="search" aria-label="Search tickets" placeholder="Find by title or full key"
          maxLength={BOARD_SEARCH_MAX} value={model.search} onChange={(e) => model.setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      </div>
      {directory.failed ? <ReadFailure retry={directory.retry} /> : directory.loading ? <p role="status">Loading databases…</p>
        : !model.database ? <p>No active issue database is paired. Ask a manager to choose this Board in Database settings.</p> : model.failed ? <ReadFailure retry={model.retry} />
          : model.loading ? <p role="status">Searching…</p> : !model.items.length ? <p>No matching issues.</p> :
            <ul className="max-h-60 divide-y divide-border overflow-auto">
              {model.items.map((item) => <li key={item.ticketId}>
                <label className="flex cursor-pointer items-center gap-2 py-2 [overflow-wrap:anywhere]">
                  <input type="checkbox" checked={model.checked(item)} onChange={(e) => model.toggle(item, e.target.checked)} />
                  <span className="font-mono">{item.key}</span><span className="mr-auto">{item.title}</span><span>{item.stateName}</span>
                </label>
              </li>)}
            </ul>}
      {model.more && <Button disabled={model.paging} onClick={model.next}>More results</Button>}
    </fieldset>
    <p>{delta.add.length} to add · {delta.remove.length} to remove</p>
    {model.pairChanged && !directory.failed && !directory.loading && <p role="alert">The paired database changed. Cancel and reopen to select issues.</p>}
    {model.overLimit && <p role="alert">Save up to {TICKET_DELTA_LIMIT} additions and {TICKET_DELTA_LIMIT} removals at once.</p>}
    {model.stale && <div role="alert">Links changed. Review the latest list above and your selections.
      <ul>{model.pending.map(({ adding, row, ref }) => <li key={ref.databaseId + "/" + ref.ticketId}>
        {adding ? "Add" : "Remove"} · {row ? row.key + " " + row.title : "Issue unavailable"}
      </li>)}</ul>
      <Button disabled={current.incomplete} onClick={model.review}>Use latest links and keep my changes</Button>
    </div>}
    <Feedback command={save} />
    <Button variant="primary" disabled={!model.canSave} onClick={() => save.submit(delta)}>Save links</Button>{" "}
    <Button disabled={save.busy} onClick={close}>Cancel</Button>
  </div>;
}

export function LinkedTickets({ board, issue, archiveRev, editable }: { board: string; issue: string; archiveRev: string; editable: boolean }) {
  const model = useLinkedTickets(board, issue, archiveRev);
  const [editing, setEditing] = useState<string | null>(null);
  const open = editing === model.identity && editable;
  return <section className="space-y-2 text-control">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-medium">Linked issues</h2>
      {!open && editable && model.links && !model.failed && <Button size="sm" onClick={() => setEditing(model.identity)}>Link issues</Button>}
    </div>
    {model.loading && <p role="status">Loading links…</p>}
    {model.failed && <p role="alert">Issue links are incomplete. <Button onClick={model.retry}>Retry</Button></p>}
    {model.links && !model.failed && !model.links.items.length && <p>No linked issues.</p>}
    <ul>{model.links?.items.map((item) => <li key={item.databaseId + "/" + item.ticketId}>
      <Link className="flex flex-wrap gap-2 py-1 hover:underline [overflow-wrap:anywhere]" href={issueHref(item.databaseId, item.ticketId)}>
        <span className="font-mono text-accent">{item.key}</span><span>{item.databaseName}</span>
        <span className="mr-auto">{item.title}</span><span>{item.stateName}</span>
      </Link>
    </li>)}</ul>
    {open && model.links && <Picker key={model.identity} board={board} current={model.links} close={() => setEditing(null)} />}
  </section>;
}
