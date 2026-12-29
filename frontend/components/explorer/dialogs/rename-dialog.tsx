"use client";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { identityEpoch } from "@/lib/identity-epoch";
import { useRenameDialog } from "./use-rename-dialog";

type RenameProps = { filePath: string; onClose: () => void };

export function RenameDialog({ open, filePath, onClose }: RenameProps & { open: boolean }) {
  // Remount even if a different selection has the same basename. Neither
  // the draft nor an agent acknowledgement belongs to the next opening.
  return open ? <RenameForm key={`${identityEpoch()}:${filePath}`} filePath={filePath} onClose={onClose} /> : null;
}

function RenameForm({ filePath, onClose }: RenameProps) {
  const model = useRenameDialog(filePath, onClose);
  return (
    <Dialog open onClose={model.close} title="Rename" containKeys>
      <form onSubmit={(event) => { event.preventDefault(); void model.submit(); }} className="space-y-3">
        <Input
          autoFocus
          label="New name"
          value={model.name}
          onChange={(event) => model.edit(event.target.value)}
          disabled={model.pending}
          error={model.error && <span role="alert">{model.error}</span>}
          className="w-full"
        />
        {model.agent && (
          <label className="flex items-start gap-2 text-sm text-text-primary">
            <input
              type="checkbox"
              checked={model.acknowledged}
              onChange={(event) => model.setAcknowledged(event.target.checked)}
              disabled={model.pending}
              className="mt-1"
            />
            I understand that renaming on this agent may replace a file with the same name. Version history is unavailable.
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={model.close}>{model.pending ? "Close" : "Cancel"}</Button>
          <Button type="submit" variant="primary" size="sm" disabled={!model.canSubmit}>
            {model.pending ? "Renaming…" : "Rename"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
