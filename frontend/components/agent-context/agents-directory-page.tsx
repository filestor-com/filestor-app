"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { HardDrive, Layers3 } from "lucide-react";
import { DirectoryNewMenu, FolderMeta } from "@/components/explorer/directory-controls";
import { LinkedDirectory } from "@/components/explorer/linked-directory";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { MenuItem } from "@/components/ui/menu";
import { itemCountLabel } from "@/lib/folder-meta";
import { useWorkspaceIdentity } from "@/lib/hooks";
import { ADD_STORAGE_SETTINGS_PATH } from "@/lib/settings-sections";
import { useAgentsDirectory } from "./use-context-storage";

export function AgentsDirectoryPage() {
  const id = useSearchParams().get("root");
  const { userId, organizationId, role } = useWorkspaceIdentity();
  return <Directory key={JSON.stringify([userId, organizationId, role, id])} id={id} />;
}

function Directory({ id }: { id: string | null }) {
  const model = useAgentsDirectory(id);
  const { volume, entries, attach, detach, attachTeam, detachTeam, pending } = model;
  if (model.status === "loading") return <p role="status" className="p-6">Loading storage…</p>;
  if (model.status === "error") return <ErrorBanner>Couldn&apos;t load storage. <Button onClick={model.retry}>Retry</Button></ErrorBanner>;
  if (id !== null && !volume) return <div className="p-6">
    <PageHeader title="Storage unavailable" />
    <Link className="text-accent underline" href="/agents">All agents</Link>
  </div>;
  return <div className="flex h-full w-full min-w-0 flex-col">
    <LinkedDirectory section="agents" location={volume?.href ?? "/agents"} title={volume?.name ?? "Agents"}
      crumbs={[]} parentHref={volume && "/agents"} icon={volume ? <HardDrive size={22} /> : <Layers3 size={22} />}
      meta={volume ? <FolderMeta provider="r2" role={model.role} count={entries.length} /> : itemCountLabel(entries.length, false)}
      label="Agents" entries={entries}
      actions={pending ? <span role="status">Updating storage…</span> : <>
        {(attach || attachTeam) && <DirectoryNewMenu>
          {attach && <MenuItem icon={<Layers3 size={14} />} onSelect={attach}>Create Agent Context</MenuItem>}
          {attachTeam && <MenuItem icon={<Layers3 size={14} />} onSelect={attachTeam}>Create Team Context</MenuItem>}
        </DirectoryNewMenu>}
        {detach && <Button size="sm" variant="secondary" onClick={detach}>{detachTeam ? "Detach Your Context" : "Detach empty database"}</Button>}
        {detachTeam && <Button size="sm" variant="secondary" onClick={detachTeam}>Detach Team Context</Button>}
      </>}
      emptyMessage={model.storage ? <>Agent Context is on another volume. <Link className="text-accent underline" href="/agent-context">Your Context</Link></>
        : !model.canManage ? "A workspace manager can set up Agent Context."
        : volume ? "Choose New to create the private Agent Context database here. Existing instructions will move here and stay private."
        : model.volumes.length ? <>Choose one volume for Agent Context. {model.volumes.map(v =>
          <Link key={v.id} href={v.href} className="mr-3 text-accent underline">{v.name}</Link>)}</>
        : <Link className="text-accent underline" href={ADD_STORAGE_SETTINGS_PATH}>Add R2 storage for Agent Context</Link>}>
      {model.personalError && <ErrorBanner>Couldn’t load Your Context. <Button onClick={model.retry}>Retry</Button></ErrorBanner>}
      {model.teamError && <ErrorBanner>Couldn’t load Team Context. <Button onClick={model.retryTeam}>Retry</Button></ErrorBanner>}
      {model.failure && <ErrorBanner>{model.failure}</ErrorBanner>}
    </LinkedDirectory>
  </div>;
}
