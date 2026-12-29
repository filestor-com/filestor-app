"use client";

import { useRef } from "react";
import type { IssueDatabase, TicketLayout } from "@filestor/shared/issues";
import { CircleDot } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { useStorageCrumb } from "@/components/shell/use-storage-crumb";
import { ReadFailure } from "./controls";
import { useTicketTree } from "./use-ticket-tree";
import { NewTicket } from "./new-ticket";
import { TicketToolbar } from "./ticket-toolbar";
import { TicketResults } from "./ticket-tree";
import { DatabaseSettings } from "./database-settings";
import { useDatabase } from "./use-issues";

export function IssueListPage({ db }: { db: string }) {
  const { database, layout, writable, failed, retry } = useDatabase(db);
  if (failed) return <ReadFailure retry={retry} />;
  if (!database || !layout) return <p role="status">Loading database…</p>;
  return <DatabaseView key={db} database={database} layout={layout} writable={writable} />;
}

function DatabaseView({ database, layout, writable }: {
  database: IssueDatabase; layout: TicketLayout; writable: boolean;
}) {
  const storageCrumb = useStorageCrumb("issues", database);
  const tree = useTicketTree(database.id, layout);
  const heading = useRef<HTMLHeadingElement>(null);
  return <>
    <PageHeader
      crumbs={[storageCrumb]}
      title={database.name}
      icon={<CircleDot size={20} aria-hidden="true" />}
      meta={<div className="flex flex-wrap items-center gap-2">
        <span className="font-mono">{database.key}</span>
        <span>· {database.archivedAt ? "Archived" : database.readMode === "restricted" ? "Restricted" : "Open"}</span>
        <h2 ref={heading} tabIndex={-1}>
          · {tree.matches === undefined ? "Issues" : `${tree.matches.toLocaleString()} ${tree.matches === 1 ? "issue" : "issues"}`}
        </h2>
      </div>}
      actions={<>
        {database.capabilities.manage && <DatabaseSettings database={database} layout={layout} />}
        {writable && <NewTicket tree={tree} />}
      </>}
      toolbar={<TicketToolbar tree={tree} layout={layout} />}
    />
    <TicketResults db={database.id} tree={tree} heading={heading} />
  </>;
}
