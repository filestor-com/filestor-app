"use client";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useWorkspaceSwitch } from "./use-workspace-switch";

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * The workspace switch in progress (docs/design/ui-refresh.md § 4.2,
 * Workspace switcher; amended in PR 16b): a modal over every shell page,
 * whichever control started the switch, so the page is inert — nothing is
 * edited — while open work drains and notes save. It offers to cancel
 * uploads the switch would otherwise wait for, to stay in this workspace
 * while it is still saving, and Retry after a failure.
 */
export function WorkspaceSwitchDialog() {
  const model = useWorkspaceSwitch();
  const { phase, target, failure, pending } = model;
  if (phase === "idle") return null;

  const name = target?.name ? `“${target.name}”` : "the workspace";
  const title = phase === "creating"
    ? "Creating organization"
    : phase === "failed"
      ? failure?.kind === "create" ? "Couldn't create the organization" : "Couldn't switch workspace"
      : "Switching workspace";
  const others = pending.writes + pending.attachments;

  return (
    <Dialog
      open
      title={title}
      onClose={model.stay}
      closeDisabled={phase === "creating" || phase === "switching" || phase === "reloading"}
      containKeys
    >
      {phase === "failed" ? (
        <div className="flex flex-col gap-4">
          <p role="alert" className="text-sm text-text-primary">{failure?.message}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={model.stay}>Close</Button>
            <Button variant="primary" onClick={() => { void model.retry(); }}>Retry</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p role="status" className="text-sm text-text-primary">
            {phase === "creating" && `Creating ${name}…`}
            {phase === "saving" && `Saving your work before switching to ${name}…`}
            {phase === "switching" && `Switching to ${name}…`}
            {phase === "reloading" && `Opening ${name}…`}
          </p>
          {phase === "saving" && (
            <>
              {(pending.uploads > 0 || others > 0) && (
                <ul className="flex flex-col gap-1 text-sm text-text-secondary">
                  {pending.uploads > 0 && <li>Waiting for {plural(pending.uploads, "upload", "uploads")} to finish.</li>}
                  {others > 0 && <li>Waiting for {plural(others, "change", "changes")} to finish.</li>}
                </ul>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                {pending.uploads > 0 && (
                  <Button onClick={model.cancelUploads}>Cancel {pending.uploads === 1 ? "upload" : "uploads"}</Button>
                )}
                <Button onClick={model.stay}>Stay in this workspace</Button>
              </div>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
