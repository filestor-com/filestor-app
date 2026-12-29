"use client";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { identityEpoch } from "@/lib/identity-epoch";
import { useNewEntryDialog } from "./use-new-entry-dialog";

type NewEntryProps = { onClose: () => void; parentPath: string; type: "file" | "directory" };

export function NewEntryDialog({ open, ...props }: NewEntryProps & { open: boolean }) {
  return open ? <NewEntryForm key={`${identityEpoch()}:${props.type}:${props.parentPath}`} {...props} /> : null;
}

function NewEntryForm({ parentPath, type, onClose }: NewEntryProps) {
  const model = useNewEntryDialog(parentPath, type, onClose);
  const fieldLabel = type === "directory" ? "Folder name" : "File name";
  return (
    <Dialog open onClose={model.close} title={type === "directory" ? "New Folder" : "New File"} containKeys>
      <form onSubmit={(event) => { event.preventDefault(); void model.submit(); }} className="space-y-3">
        <Input
          autoFocus
          label={fieldLabel}
          placeholder={fieldLabel}
          value={model.name}
          onChange={(event) => model.edit(event.target.value)}
          disabled={model.pending}
          error={model.error && <span role="alert">{model.error}</span>}
          className="w-full"
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={model.close}>{model.pending ? "Close" : "Cancel"}</Button>
          <Button type="submit" variant="primary" size="sm" disabled={!model.canSubmit}>
            {model.pending ? "Creating…" : "Create"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
