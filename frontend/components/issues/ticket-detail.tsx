"use client";

import { useState } from "react";
import { CircleDot } from "lucide-react";
import { BOARD_PRIORITY_LABELS } from "@/lib/board/filters";
import { PageHeader } from "@/components/shell/page-header";
import { useStorageCrumb } from "@/components/shell/use-storage-crumb";
import { Button } from "@/components/ui/button";
import { Feedback, issueHref, ReadFailure } from "./controls";
import { TicketTree } from "./ticket-tree";
import { TicketEditor } from "./ticket-editor";
import { TicketActivity } from "./ticket-activity";
import { TicketResources } from "./ticket-resources";
import { BoardBacklinks } from "./board-backlinks";
import { useTicket } from "./use-ticket";

export function TicketDetail({ db, id }: { db: string; id: string }) {
  const model = useTicket(db, id);
  const [editing, setEditing] = useState(false);
  const { ticket, database, layout, archive, editable } = model;
  const storageCrumb = useStorageCrumb("issues", database);
  if (model.failed) return <ReadFailure retry={model.retry} />;
  if (!database || !layout || !ticket) return <p role="status">Loading issue…</p>;
  return <>
    {model.stale && <ReadFailure retry={model.retry} />}
    <PageHeader
      className="[overflow-wrap:anywhere]"
      crumbs={[
        storageCrumb,
        { name: database.name, href: issueHref(db) },
        ...ticket.ancestors.map((parent) => ({ name: parent.key, href: issueHref(db, parent.id) })),
      ]}
      title={ticket.title}
      icon={<CircleDot size={20} aria-hidden="true" />}
      meta={
        <span className="flex flex-wrap items-center gap-2">
          <span className="break-all font-mono">{ticket.key}</span>
          {database.archivedAt && <span>Database archived</span>}
          {ticket.archivedAt && <span>Archived</span>}
          <span className="capitalize">{ticket.type} · {ticket.stateName} · {BOARD_PRIORITY_LABELS[ticket.priority]} priority</span>
        </span>
      }
      actions={<>
        {editable && !editing && <Button variant="primary" disabled={archive.busy} onClick={() => setEditing(true)}>Edit issue</Button>}
        {model.canArchive && (!editing || !editable) && <Button disabled={archive.busy} onClick={() => { setEditing(false); archive.submit(ticket); }}>
          {ticket.archivedAt ? "Restore" : "Archive"}
        </Button>}
      </>}
    />
    <Feedback command={archive} />
    {editing && editable ? <TicketEditor ticket={ticket} layout={layout} close={() => setEditing(false)} /> : <>
      <div className="flex flex-wrap items-center gap-3 text-text-secondary">
        <span>{model.unavailable ? "Unavailable · unassigned" : ticket.assigneeName ?? "Unassigned"}</span>
        {ticket.dueDate && <span>Due {ticket.dueDate}</span>}
        {ticket.labels.map((label) => <span className="break-all rounded bg-bg-selected px-2 py-1 text-meta text-text-on-selected" key={label}>{label}</span>)}
      </div>
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{ticket.description || "No description yet."}</p>
    </>}
    <TicketTree parent={ticket} db={db} layout={layout} writable={editable} />
    <BoardBacklinks db={db} ticket={id} />
    <TicketResources description={ticket.description} />
    <TicketActivity db={db} ticket={id} editable={editable} />
  </>;
}
