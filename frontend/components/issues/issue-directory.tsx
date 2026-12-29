"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CircleDot, HardDrive, Plus } from "lucide-react";
import { BOARD_KEY_PATTERN, BOARD_NAME_MAX } from "@filestor/shared/boards";
import { PageHeader } from "@/components/shell/page-header";
import { ADD_STORAGE_SETTINGS_PATH } from "@/lib/settings-sections";
import { Button, buttonClasses } from "@/components/ui/button";
import { useBoardGroupOptions } from "@/components/board/use-board-directory";
import { Feedback, ReadFailure, field, issueDirectoryHref, issueHref, panel } from "./controls";
import { ArchiveToggle, DirectoryNewMenu, FolderMeta } from "@/components/explorer/directory-controls";
import { LinkedDirectory } from "@/components/explorer/linked-directory";
import { Dialog } from "@/components/ui/dialog";
import { MenuItem } from "@/components/ui/menu";
import { useIssueDirectory } from "./use-issues";

function NewDatabase({ directory, close }: { directory: ReturnType<typeof useIssueDirectory>; close: () => void }) {
  const { create: command, storage: { roots }, selected } = directory;
  const [choice, setChoice] = useState(selected?.id ?? (roots.length === 1 ? roots[0].id : ""));
  const rootId = roots.some((root) => root.id === choice) ? choice : "";
  const [restricted, setRestricted] = useState(true);
  const groups = useBoardGroupOptions(restricted);
  return <form className="space-y-3" onSubmit={(event) => {
    event.preventDefault();
    if (!rootId || command.busy) return;
    const data = new FormData(event.currentTarget);
    command.submit({ name: String(data.get("name")).trim(), key: String(data.get("key")).toUpperCase(),
      rootId, readMode: restricted ? "restricted" : "open", groupIds: data.getAll("group").map(String) });
  }}>
    <fieldset disabled={command.busy} className={selected ? "grid min-w-0 gap-4" : "flex flex-wrap gap-4"}>
      <label className="grid gap-1">Name<input autoFocus className={field} name="name" required maxLength={BOARD_NAME_MAX} /></label>
      <label className="grid gap-1">Prefix<input name="key" required className={field + " uppercase"} maxLength={10}
        pattern={BOARD_KEY_PATTERN.source.replaceAll("A-Z", "A-Za-z")} title="2–10 letters or digits starting with a letter" placeholder="WEB" /></label>
      <label className="grid gap-1">Storage<select className={field} name="root" required value={rootId}
        onChange={(event) => setChoice(event.target.value)}>
        <option value="" disabled>Choose R2 storage</option>
        {roots.map((root) => <option value={root.id} key={root.id}>{root.name}</option>)}
      </select></label>
      <label className="grid gap-1">Viewer access<select className={field} value={restricted ? "restricted" : "open"}
        onChange={(e) => setRestricted(e.target.value === "restricted")}>
        <option value="restricted">Selected groups only</option><option value="open">All workspace viewers</option>
      </select></label>
      {restricted && <div className="flex w-full flex-wrap gap-3">
        <span>Editors and managers always have access.</span>
        {groups.status === "error" && <ReadFailure retry={groups.retry} />}
        {groups.groups.map((group) => <label key={group.id}><input type="checkbox" name="group" value={group.id} /> {group.name}</label>)}
      </div>}
    </fieldset>
    <Feedback command={command} />
    <div className="flex gap-2">
      <Button variant="primary" type="submit" disabled={command.busy || !rootId}>Create database</Button>
      <Button type="button" disabled={command.busy} onClick={close}>Cancel</Button>
    </div>
  </form>;
}

export function IssueDirectoryPage() {
  const rootId = useSearchParams().get("root");
  return <Directory key={rootId === null ? "all" : `root:${rootId}`} rootId={rootId} />;
}

function Directory({ rootId }: { rootId: string | null }) {
  const [showArchived, setShowArchived] = useState(false);
  const params = useSearchParams();
  const archived = rootId === null ? showArchived : params.get("archived") === "1";
  const [creating, setCreating] = useState(false);
  const router = useRouter();
  const directory = useIssueDirectory(archived, rootId, (database) => router.push(issueHref(database.id)));
  const { storage, selected } = directory;
  const close = () => { directory.create.reset(); setCreating(false); };
  const form = creating && directory.canCreate && <NewDatabase directory={directory} close={close} />;

  if (selected) {
    const ready = !directory.loading && !directory.failed;
    return (
      <>
        <LinkedDirectory
          section="issues"
          location={issueDirectoryHref(selected.id, archived)}
          title={selected.name}
          crumbs={[]}
          parentHref="/issues"
          icon={<HardDrive size={22} />}
          meta={<FolderMeta provider="r2" role={directory.role} count={ready ? directory.entries.length : undefined} />}
          label="Issue databases"
          entries={directory.entries}
          emptyMessage={ready && "No issue databases yet."}
          actions={
            <>
              {directory.canCreate && (
                <DirectoryNewMenu>
                  <MenuItem icon={<CircleDot size={14} />} onSelect={() => setCreating(true)}>New database</MenuItem>
                </DirectoryNewMenu>
              )}
              <ArchiveToggle label="Show archived" active={archived} onChange={(active) => router.replace(issueDirectoryHref(selected.id, active))} />
            </>
          }
        >
          {directory.loading && <p role="status" className="p-3">Loading databases…</p>}
          {directory.failed && <ReadFailure retry={directory.retry} />}
        </LinkedDirectory>
        {form && (
          <Dialog open title="New issue database" onClose={close} closeDisabled={directory.create.busy} restoreFocus containKeys>
            {form}
          </Dialog>
        )}
      </>
    );
  }

  if (rootId !== null) {
    if (storage.status === "loading") return <p role="status" className="p-6">Loading storage…</p>;
    return <div className="space-y-3 p-6">
      {directory.unavailable
        ? <p role="alert">Storage unavailable.</p>
        : <p role="alert">Couldn’t load storage. <Button onClick={storage.retry}>Retry storage</Button></p>}
      <Link href="/issues" className="text-accent hover:underline">All issue databases</Link>
    </div>;
  }

  return <>
    <PageHeader title="Issues" icon={<CircleDot />}
      meta="Workspace issue databases"
      toolbar={<div className="flex flex-wrap items-center justify-between gap-3">
        <label><input type="checkbox" checked={archived} onChange={() => setShowArchived(!archived)} /> Show archived</label>
        {directory.canCreate && !creating && <Button variant="primary" onClick={() => setCreating(true)}><Plus size={16} /> New database</Button>}
      </div>} />
    {directory.needsStorage && <div className={panel}>
      <p>Connect Cloudflare R2 storage before creating an issue database.</p>
      <Link className={buttonClasses({ variant: "primary" })} href={ADD_STORAGE_SETTINGS_PATH}>Connect storage</Link>
    </div>}
    {storage.status === "error" && <p role="alert">Couldn’t load storage. <Button onClick={storage.retry}>Retry storage</Button></p>}
    {form && <div className={panel}><h2 className="text-h2">New issue database</h2>{form}</div>}
    {directory.failed ? <ReadFailure retry={directory.retry} /> : directory.loading ? <p role="status">Loading databases…</p>
      : !directory.items.length ? <p>No issue databases yet.</p>
      : <ul className="divide-y divide-border rounded-lg border border-border">
        {directory.items.map((item) => <li key={item.id}>
          <Link href={issueHref(item.id)} className="flex flex-wrap items-center gap-3 p-4 hover:bg-bg-hover">
            <span className="rounded bg-bg-selected px-2 py-1 font-mono text-text-on-selected">{item.key}</span>
            <span className="min-w-0 flex-1 break-words font-medium">{item.name}</span>
            {item.archivedAt && <span>Archived</span>}<span className="capitalize text-text-muted">{item.readMode}</span>
          </Link>
        </li>)}
      </ul>}
  </>;
}
