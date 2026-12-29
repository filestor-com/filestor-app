import Link from "next/link";
import { issueHref } from "@/lib/board/location";
import { Button } from "@/components/ui/button";
import { useBacklinks } from "./use-lineage";

export function BoardBacklinks({ db, ticket }: { db: string; ticket: string }) {
  const model = useBacklinks(db, ticket);
  return <section className="space-y-2">
    <h2 className="text-h2">Linked board issues</h2>
    {model.loading && <p role="status">Checking links…</p>}
    {model.incomplete && <p role="alert">Board links are incomplete. <Button onClick={model.retry}>Retry</Button></p>}
    {!model.incomplete && !model.more && !model.loading && !model.items.length && <p>No linked board issues.</p>}
    <ul className="divide-y divide-border">
      {model.items.map((row) => <li key={row.boardId + "/" + row.issueId}>
        <Link href={issueHref(row.boardId, row.issueId)} className="flex flex-wrap items-center gap-2 py-2 hover:underline">
          <span className="font-mono text-accent">{row.key}</span>
          <span className="text-text-muted">{row.boardName}</span>
          <span className="mr-auto break-words">{row.title}</span>
          <span>{row.stateName}</span>
        </Link>
      </li>)}
    </ul>
    {model.more && !model.incomplete && <Button disabled={model.paging} onClick={model.next}>Check more boards</Button>}
  </section>;
}
