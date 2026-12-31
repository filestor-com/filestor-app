"use client";

import Link from "next/link";
import { ArrowDown, ArrowUp, Layers3, Pencil, Plus } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { useContextStorage } from "./use-context-storage";
import type { ContextOwner, TeamContextStorage } from "@filestor/shared/contracts";
import { WorkspacePage } from "@/components/shell/workspace-page";
import { PageHeader } from "@/components/shell/page-header";
import { SidebarSectionIcon } from "@/components/shell/sidebar-section-icon";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { cx, focusRing } from "@/components/ui/styles";
import { useWorkspaceIdentity } from "@/lib/hooks";
import { ContextEditor, typeNames } from "./context-editor";
import { useAgentContext } from "./use-agent-context";

export function AgentContextPage() {
  const { userId, organizationId, role } = useWorkspaceIdentity();
  return <WorkspacePage key={JSON.stringify([userId, organizationId, role])}>
    {userId && organizationId
      ? <ContextList owner={{ userId, organizationId }} />
      : <p role="status">Loading workspace…</p>}
  </WorkspacePage>;
}

export function TeamContextPage() {
  const { userId, organizationId, role, team, teamInfo, volumeError, retryTeam } = useContextStorage();
  return <WorkspacePage key={JSON.stringify([userId, organizationId, role, "team", teamInfo?.storage?.databaseId, teamInfo?.policy?.suspended])}>
    {team.isError || volumeError ? <p role="alert">Couldn’t load Team Context. <Button onClick={retryTeam}>Retry</Button></p>
      : userId && organizationId && teamInfo ? <ContextList owner={{ userId, organizationId }} team={teamInfo} />
      : <p role="status">Loading workspace…</p>}
  </WorkspacePage>;
}

const grid = "grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2 md:grid-cols-[7rem_10rem_minmax(0,1fr)]";

function ContextList({ owner, team }: { owner: ContextOwner; team?: TeamContextStorage }) {
  const model = useAgentContext(owner, team);
  const { list, entries, pending, editing } = model;
  return <>
    <PageHeader
      crumbs={[model.crumb]}
      title={team ? "Team Context" : "Your Context"}
      icon={<Layers3 size={20} aria-hidden />}
      meta={list.isSuccess && <>{team ? "Shared" : "Private"} · {entries.length.toLocaleString()} {entries.length === 1 ? "instruction" : "instructions"}</>}
      actions={model.canEdit &&
        <Button variant="primary" onClick={() => model.edit("new")} disabled={pending || !model.attached}>
          <Plus size={16} aria-hidden /> Add instruction
        </Button>
      }
    />
    {model.policy && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3 text-control">
      <div>
        <p className="font-medium">Agent acknowledgement · {model.policy.suspended ? "Suspended" : model.policy.mode === "required" ? "Required" : "Optional"}</p>
        <p className="text-text-secondary">{model.policy.suspended
          ? "Team Context is suspended. You can delete instructions and detach the empty database under Agents."
          : "Team instructions take precedence over conflicting personal preferences."}</p>
      </div>
      {model.canChangePolicy && <Button variant="secondary" disabled={pending} onClick={model.reviewPolicy}>
        {model.policy.mode === "required" ? "Make optional" : "Require Team Context"}
      </Button>}
    </div>}
    {model.review && <Dialog open title={model.review.mode === "required" ? "Require Team Context?" : "Make Team Context optional?"}
      onClose={model.cancelPolicy} closeDisabled={pending} restoreFocus>
      <p className="mb-4 text-control">{model.review.mode === "required"
        ? "Tokens without team access will stop working on Notes, Files, Issues and Boards. Replace them in Settings → API Tokens with Read team context selected. Agents must acknowledge matching instructions before work."
        : "Tokens without team access will be able to work without receiving team instructions. Existing grants will stay unchanged."}</p>
      {model.failure && <p role="alert">{model.failure}</p>}
      <div className="flex justify-end gap-2">
        <Button disabled={pending} onClick={model.cancelPolicy}>Cancel</Button>
        <Button variant="primary" disabled={pending} onClick={model.confirmPolicy}>Confirm</Button>
      </div>
    </Dialog>}
    {list.isSuccess && !model.attached && <p className="py-2 text-text-secondary">
      A workspace manager must choose a volume under <Link className="text-accent underline" href="/agents">Agents</Link> before you can edit instructions.
    </p>}
    {list.isPending ? <p role="status">Loading instructions…</p> : list.isError ? (
      <p role="alert">Couldn’t load {team ? "team" : "your"} instructions. <Button disabled={list.isFetching} onClick={() => void list.refetch()}>Retry</Button></p>
    ) : !entries.length ? model.attached && (
      <p className="text-text-secondary">{team ? "No team instructions yet." : "Add instructions for your authorized AI agents. Only you can edit them."}</p>
    ) : <div>
      <div aria-hidden className={cx(grid, "hidden text-meta font-medium text-text-secondary md:grid")}>
        <span>Type</span><span>Priority</span><span>Instruction</span>
      </div>
      <ul aria-label={team ? "Team instructions" : "Your instructions"} className="divide-y divide-border border-y border-border">
        {entries.map(({ original, raise, lower }) => {
          const name = typeNames[original.type];
          return <li className={cx(grid, "hover:bg-bg-hover")} key={original.id}>
            <span className="flex items-center gap-2 text-control text-text-secondary">
              <SidebarSectionIcon section={name} />{name}
            </span>
            <div className="flex items-center gap-1 tabular-nums" role="group" aria-label={`Priority for ${original.instruction}`}>
              <span className="min-w-6"><span className="sr-only">Priority </span>{original.priority}</span>
              {model.canEdit && <><IconButton aria-label="Raise priority" icon={<ArrowUp size={15} />} onClick={raise} disabled={pending || !model.attached || !raise} />
              <IconButton aria-label="Lower priority" icon={<ArrowDown size={15} />} onClick={lower} disabled={pending || !model.attached || !lower} /></>}
            </div>
            <div className="col-span-full min-w-0 text-control md:col-span-1">
              {model.canDelete ? <button type="button"
                aria-label={`${model.canEdit ? "Edit" : "Delete"} instruction ${original.instruction}`}
                className={cx(focusRing, "flex w-full items-center justify-between gap-3 whitespace-pre-wrap text-left hover:text-accent max-md:min-h-11")}
                disabled={pending || !model.attached} onClick={() => model.edit(original)}>
                <span className="min-w-0 [overflow-wrap:anywhere]">{original.instruction}</span>
                {model.canEdit ? <Pencil size={14} aria-hidden className="shrink-0 text-text-muted" /> : <span className="text-danger">Delete</span>}
              </button> : <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{original.instruction}</p>}
              {"updatedAt" in original && "updatedBy" in original && <p className="text-meta text-text-muted">
                {String(original.updatedBy ?? "Former member")} · {new Date(String(original.updatedAt)).toLocaleString()}
              </p>}
            </div>
          </li>;
        })}
      </ul>
    </div>}
    {model.failure && !editing && !model.review && <p role="alert" className="text-danger">{model.failure}</p>}
    <p role="status" className="text-meta text-text-secondary empty:sr-only">{model.feedback}</p>
    {editing && <ContextEditor model={model} original={editing === "new" ? null : editing} />}
  </>;
}
