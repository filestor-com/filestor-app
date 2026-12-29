"use client";

import { useExplorerStore } from "@/lib/store";
import { FolderTreePicker } from "@/components/organization/folder-tree-picker";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Select } from "@/components/ui/select";
import type { StorageRoot } from "@/lib/api";
import { identityEpoch } from "@/lib/identity-epoch";
import { useFolderActionDialog, useFolderActionRoot, type FolderAction } from "./use-folder-action-dialog";

interface FolderActionDialogProps {
  open: boolean;
  action: FolderAction;
  paths: string[];
  onClose: () => void;
}

export function FolderActionDialog({ open, ...props }: FolderActionDialogProps) {
  const root = useFolderActionRoot(props.paths);
  const keyPaths = useExplorerStore(({ moveBatch }) =>
    props.action === "move" && moveBatch?.remaining === props.paths ? moveBatch.original : props.paths);
  if (!open) return null;
  // Keep progress across listing refreshes, but never across distinct dialogs.
  const key = JSON.stringify([identityEpoch(), root?.id, root?.path, props.action, keyPaths]);
  return <FolderActionForm key={key} root={root} {...props} />;
}

function FolderActionForm({ action, paths, root, onClose }: Omit<FolderActionDialogProps, "open"> & { root: StorageRoot | null }) {
  const { relativePath, setRelativePath, completed, total, submitting, targetInvalid, error, submit, close } =
    useFolderActionDialog(action, paths, root, onClose);
  const actionLabel = action === "move" ? "Move" : "Copy";
  const progressLabel = action === "move" ? "Moving..." : "Copying...";

  return (
    <Dialog open containKeys onClose={close} title={`${actionLabel} to`}>
      <div className="flex flex-col gap-4">
        {!root ? (
          <p className="text-sm text-text-secondary">No storage volumes are available.</p>
        ) : (
          <fieldset disabled={submitting} className="flex min-w-0 flex-col gap-4">
            <Select label="Storage volume" className="w-full">
              <option value={root.id}>{root.name}</option>
            </Select>
            <FolderTreePicker root={root} value={relativePath} onChange={setRelativePath} />
            {targetInvalid && (
              <p className="text-xs text-danger">Choose a different destination folder.</p>
            )}
          </fieldset>
        )}

        {error && <ErrorBanner>{error}</ErrorBanner>}
        {completed > 0 && (
          <p className="text-sm text-text-secondary">
            Moved {completed} of {total}. Only the remaining items will move to the selected folder.
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button size="sm" onClick={close} disabled={submitting}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={() => { void submit(); }} disabled={submitting || targetInvalid}>
            {submitting ? progressLabel : actionLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
