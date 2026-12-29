"use client";

import type { TicketComment } from "@filestor/shared/issues";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Feedback, ReadFailure, field } from "./controls";
import { useActivity, useComment } from "./use-ticket-activity";
import { ProposeTasks, ReviewTasks } from "./ticket-suggestions";

const actions: Record<string, string> = {
  "ticket.propose": "proposed a breakdown", "ticket.accept": "accepted suggested tasks",
  "ticket.create": "created the issue", "ticket.update": "updated the issue",
  "ticket.archive": "archived the issue", "ticket.restore": "restored the issue",
  "ticket.comment": "commented", "ticket.comment_edit": "edited a comment",
  "ticket.comment_redact": "removed a comment", "issue_database.states_update": "migrated the status",
};

function Comment({ db, ticket, comment }: { db: string; ticket: string; comment: TicketComment }) {
  const model = useComment(db, ticket, comment);
  const [removeRev, setRemoveRev] = useState<string | null>(null);
  const { draft, change, remove, busy } = model;
  return <div className="space-y-2">
    <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{comment.body}</p>
    {comment.editedAt && <small>Edited</small>}
    {draft && comment.canEdit && <>
      <textarea aria-label="Edit comment" autoFocus className={field + " w-full"} disabled={busy} value={draft.body} onChange={(e) => model.update(e.target.value)} />
      {model.conflict && <p role="alert">This comment changed. <Button onClick={model.retain}>Keep my edit</Button></p>}
      <Button disabled={busy || model.conflict || !draft.body.trim()} onClick={() => change.submit(draft)}>Save comment</Button>{" "}
      <Button disabled={busy} onClick={model.cancel}>Cancel</Button>
    </>}
    {!draft && comment.canEdit && <Button size="sm" variant="ghost" disabled={busy} onClick={model.edit}>Edit comment</Button>}
    {comment.canRedact && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoveRev(comment.bodyRev)}>Remove comment</Button>}
    <ConfirmDialog open={removeRev !== null && comment.canRedact} danger title="Remove comment?"
      message="This permanently removes the comment text from the activity." confirmLabel="Remove permanently"
      onCancel={() => setRemoveRev(null)} onConfirm={() => {
        if (removeRev !== null) remove.submit(removeRev);
        setRemoveRev(null);
      }} />
    <Feedback command={change} /><Feedback command={remove} />
  </div>;
}

export function TicketActivity({ db, ticket, editable }: { db: string; ticket: string; editable: boolean }) {
  const activity = useActivity(db, ticket);
  return <section className="space-y-3">
    <h2 className="text-h2">Activity</h2>
    {activity.stale && <ReadFailure retry={activity.retry} />}
    {editable && !activity.failed && <ProposeTasks db={db} ticket={ticket} />}
    {editable && !activity.failed && <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); activity.create.submit(activity.body); }}>
      <textarea aria-label="New comment" className={field + " w-full"} placeholder="Write a comment…" disabled={activity.create.busy}
        value={activity.body} onChange={(e) => activity.setBody(e.target.value)} />
      <Button type="submit" disabled={!activity.body.trim() || activity.create.busy}>Comment</Button>
      <Feedback command={activity.create} />
    </form>}
    {activity.failed ? <ReadFailure retry={activity.retry} /> : activity.loading ? <p role="status">Loading activity…</p> : <>
      <ol className="divide-y divide-border">
        {activity.events.map((event) => <li key={event.id} className="space-y-2 py-3">
          <p className="text-text-secondary"><strong>{event.actorName ?? "Former member"}</strong>
            {event.origin === "token" && " via " + (event.clientLabel || "API")} {actions[event.action] ?? event.action}
            {event.fields.length > 0 && " · " + event.fields.join(", ")} · <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time></p>
          {event.proposal && <ReviewTasks db={db} ticket={ticket} proposal={event.proposal} editable={editable} />}
          {event.comment && (event.comment.body === null ? <p>Comment removed</p> :
            <Comment db={db} ticket={ticket} comment={event.comment} />)}
        </li>)}
      </ol>
      {activity.more && <Button disabled={activity.paging} onClick={activity.next}>Older activity</Button>}
    </>}
  </section>;
}
