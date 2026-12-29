import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useTicketResources } from "./use-ticket-resources";

export function TicketResources({ description }: { description: string }) {
  const resources = useTicketResources(description);
  return <section className="space-y-2">
    <h2 className="text-h2">Linked resources</h2>
    {resources.failed ? <p role="alert">Couldn’t verify resources. <Button onClick={resources.retry}>Retry</Button></p>
      : resources.loading ? <p role="status">Checking resources…</p> : !resources.items.length ? <p>No linked resources.</p>
        : <ul>{resources.items.map((item, index) => <li key={index}>
          <Link href={item.href} className="break-all text-accent hover:underline">{item.note ? "Notes" : "Files"} · {item.name}</Link>
        </li>)}</ul>}
  </section>;
}
