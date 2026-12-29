"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useBulkDelete } from "@/components/explorer/use-bulk-delete";
import { focusAfterRemoval, type Removal } from "@/components/explorer/entry-focus";
import { useExplorerStore } from "@/lib/store";

/**
 * Delete confirmation dialog shared by the Delete keypress + the
 * context-menu Delete action. Goes through `api.files.bulkDelete` so
 * partial failures surface the same way as the toolbar Delete — one
 * code path, one set of error semantics. Single-item deletes are just a
 * batch of size 1. After a delete, focus goes to the entry that took the
 * deleted ones' place (their row, or the button that opened this, went).
 */
export function DeleteDialog({ open, onClose, paths }: { open: boolean; onClose: () => void; paths: string[] }) {
  /** The confirmed delete, for the focus once this closes. */
  const [removal, setRemoval] = useState<Removal | null>(null);
  const { deleting, errors, clearErrors, deletePaths } = useBulkDelete(paths, {
    onFullSuccess: onClose,
    onDeleted: (deleted) => setRemoval((current) => current && { ...current, removed: deleted }),
  });

  const close = () => {
    if (!deleting) {
      clearErrors();
      onClose();
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Confirm Delete"
      restoreFocus
      onAfterClose={() => {
        if (removal) focusAfterRemoval(removal);
        setRemoval(null);
      }}
    >
      <div className="space-y-3">
        {errors.length === 0 ? (
          <p className="text-sm text-text-secondary">
            Delete {paths.length} item{paths.length !== 1 ? "s" : ""}? This cannot be undone.
          </p>
        ) : (
          <div className="rounded-[var(--radius-input)] border border-danger bg-danger/10 px-3 py-2 text-sm text-text-primary">
            <p className="font-medium">
              {errors.length} item{errors.length === 1 ? "" : "s"} couldn't be deleted:
            </p>
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs">
              {errors.slice(0, 10).map((e) => (
                <li key={e.path}>
                  <span className="font-mono">{e.path}</span> — {e.error}
                </li>
              ))}
              {errors.length > 10 && (
                <li className="text-text-muted">…and {errors.length - 10} more</li>
              )}
            </ul>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button size="sm" onClick={close} disabled={deleting}>
            {errors.length > 0 ? "Close" : "Cancel"}
          </Button>
          {errors.length === 0 && (
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                // The folder's order now: by the time this closes, a refetch
                // may have dropped the deleted rows from it.
                setRemoval({ order: [...useExplorerStore.getState().visiblePaths], removed: [] });
                void deletePaths();
              }}
              disabled={deleting}
            >
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
