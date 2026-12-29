"use client";

import { BOARD_PRIORITIES, BOARD_TITLE_MAX, type BoardPriority } from "@filestor/shared/boards";
import { TICKET_TYPES, type Ticket, type TicketLayout, type TicketType } from "@filestor/shared/issues";
import { BOARD_PRIORITY_LABELS } from "@/lib/board/filters";
import { Button } from "@/components/ui/button";
import { useTicketDraft } from "./use-ticket";
import { Feedback, field, panel } from "./controls";

export function TicketEditor({ ticket, layout, close }: { ticket: Ticket; layout: TicketLayout; close: () => void }) {
  const draft = useTicketDraft(ticket, close);
  const { values, update, save } = draft;
  return <form className={panel} onSubmit={(e) => { e.preventDefault(); draft.submit(); }}>
    <fieldset className="grid min-w-0 gap-3 md:grid-cols-3" disabled={save.busy}>
      <label className="grid min-w-0 gap-1 md:col-span-3">Title
        <input className={field} autoFocus required maxLength={BOARD_TITLE_MAX} value={values.title} onChange={(e) => update("title", e.target.value)} />
      </label>
      <label className="grid min-w-0 gap-1 md:col-span-3">Description
        <textarea rows={6} className={field} placeholder="Include workspace Notes and Files links here" value={values.description}
          onChange={(e) => update("description", e.target.value)} />
      </label>
      <label className="grid min-w-0 gap-1">Type
        <select className={field + " capitalize"} value={values.type} onChange={(e) => update("type", e.target.value as TicketType)}>
          {TICKET_TYPES.map((type) => <option key={type}>{type}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1">Status
        <select className={field} value={values.stateId} onChange={(e) => update("stateId", e.target.value)}>
          {layout.states.map((state) => <option key={state.id} value={state.id}>{state.name} · {state.category.replace("_", " ")}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1">Priority
        <select className={field} value={values.priority} onChange={(e) => update("priority", Number(e.target.value) as BoardPriority)}>
          {BOARD_PRIORITIES.map((p) => <option key={p} value={p}>{BOARD_PRIORITY_LABELS[p]}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1">Assignee
        <select className={field} value={values.assigneeMemberId ?? ""} onChange={(e) => update("assigneeMemberId", e.target.value || null)}>
          <option value="">Unassigned</option>
          {values.assigneeMemberId && !layout.assignees.some((a) => a.id === values.assigneeMemberId)
            && <option disabled value={values.assigneeMemberId}>Unavailable · unassigned</option>}
          {layout.assignees.map((member) => <option key={member.id} value={member.id}>{member.name ?? member.id}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1">Due date
        <input className={field} type="date" value={values.dueDate ?? ""} onChange={(e) => update("dueDate", e.target.value || null)} />
      </label>
      <label className="grid min-w-0 gap-1">Labels
        <input className={field} value={draft.labels} placeholder="Separate with commas" onChange={(e) => draft.changeLabels(e.target.value)} />
      </label>
    </fieldset>
    <Feedback command={save} />
    {draft.conflicts.map((name) => <div key={name} role="alert" className="space-y-2">
      <p className="break-words">Latest {name} · {String(ticket[name] ?? "Empty")}</p>
      <Button onClick={() => draft.retain(name)}>Keep my edit</Button> <Button onClick={() => draft.discard(name)}>Use latest</Button>
    </div>)}
    <Button variant="primary" type="submit" disabled={save.busy || !draft.changed || !!draft.conflicts.length}>Save changes</Button>{" "}
    <Button disabled={save.busy} onClick={close}>Cancel</Button>
  </form>;
}
