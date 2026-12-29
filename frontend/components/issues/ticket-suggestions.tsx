import Link from "next/link";
import { TICKET_PAGE_MAX, type TicketProposal } from "@filestor/shared/issues";
import { Button } from "@/components/ui/button";
import { Feedback, field, issueHref, panel } from "./controls";
import { usePropose, useReview } from "./use-ticket-suggestions";

export function ProposeTasks({ db, ticket }: { db: string; ticket: string }) {
  const model = usePropose(db, ticket);
  return <details className={panel}>
    <summary className="cursor-pointer">Suggest sub-issues</summary>
    <label className="grid gap-2">One title per line, up to {TICKET_PAGE_MAX}
      <textarea className={field} value={model.text} disabled={model.command.busy} onChange={(e) => model.setText(e.target.value)} />
    </label>
    <Button onClick={model.submit} disabled={!model.valid || model.command.busy}>Propose tasks</Button>
    <Feedback command={model.command} />
  </details>;
}

export function ReviewTasks({ db, ticket, proposal, editable }: {
  db: string; ticket: string; proposal: TicketProposal; editable: boolean;
}) {
  const model = useReview(db, ticket, proposal);
  return <div className={panel}>
    <h3 className="font-medium">{model.remaining ? "Review suggested tasks" : "Accepted tasks"}</h3>
    <ul className="space-y-2">
      {proposal.items.map((item) => <li className="break-words" key={item.id}>
        {item.childId ? <Link className="text-accent hover:underline" href={issueHref(db, item.childId)}>Created · {item.title}</Link> :
          <label><input type="checkbox" disabled={!editable || model.command.busy} checked={model.ids.includes(item.id)}
            onChange={() => model.toggle(item.id)} /> {item.title}</label>}
      </li>)}
    </ul>
    {editable && !!model.remaining && <Button onClick={model.accept} disabled={!model.ids.length || model.command.busy}>Accept selected ({model.ids.length})</Button>}
    <Feedback command={model.command} />
  </div>;
}
