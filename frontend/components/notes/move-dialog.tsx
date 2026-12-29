"use client";

import { useEffect, useMemo, useState } from "react";
import { Folder, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import type { NoteIndexEntry } from "@/lib/notes/types";
import { canMoveInto, destinationFolders } from "@/lib/notes/move";

export interface MoveTarget {
  /** Full storage path of the note/folder being moved. */
  path: string;
  isFolder: boolean;
  /** Display name shown in the dialog title/body. */
  name: string;
}

interface MoveDialogProps {
  target: MoveTarget | null;
  /** Full storage path of the vault root (the top-level move destination). */
  rootPath: string;
  /** Label for the vault-root row. */
  rootLabel: string;
  notes: NoteIndexEntry[];
  folders: string[];
  onClose: () => void;
  onMove: (targetDir: string) => void;
}

/**
 * Destination picker for "Move note/folder to…". Lists every folder in the
 * current vault (root first) from the in-memory tree — instant, no fetch.
 * Invalid destinations (the entry itself, its own descendants, and the folder
 * it already lives in) are rendered but disabled, so the choice always reads
 * as "where can this go".
 */
export function MoveDialog({ target, rootPath, rootLabel, notes, folders, onClose, onMove }: MoveDialogProps) {
  const [selected, setSelected] = useState<string | null>(null);

  const dests = useMemo(
    () => destinationFolders(rootPath, rootLabel, notes, folders),
    [rootPath, rootLabel, notes, folders],
  );

  // Clear the selection whenever a new move starts (or the dialog closes).
  useEffect(() => {
    setSelected(null);
  }, [target?.path]);

  if (!target) return null;

  const kind = target.isFolder ? "folder" : "note";

  return (
    // Return focus to the invoking row, including after a destination warning.
    <Dialog open onClose={onClose} title={`Move ${kind} to`} restoreFocus>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-secondary">
          Move <span className="font-medium text-text-primary">{target.name}</span> into:
        </p>

        <div className="max-h-72 overflow-auto rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary p-2">
          {dests.map((d) => {
            const enabled = canMoveInto(target.path, d.fullPath);
            const isSel = selected === d.fullPath;
            return (
              <button
                key={d.fullPath}
                type="button"
                disabled={!enabled}
                onClick={() => setSelected(d.fullPath)}
                style={{ paddingLeft: `${d.depth * 14 + 6}px` }}
                className={`flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left text-xs ${
                  isSel
                    ? "bg-accent text-text-on-accent"
                    : enabled
                      ? "text-text-primary hover:bg-bg-hover"
                      : "cursor-not-allowed text-text-muted opacity-50"
                }`}
              >
                {isSel ? <FolderOpen size={12} /> : <Folder size={12} />}
                <span className="truncate">
                  {d.depth === 0 ? `${d.name} · vault root` : d.name}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex justify-end gap-2">
          <Button size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!selected}
            onClick={() => {
              if (selected) {
                onMove(selected);
                onClose();
              }
            }}
          >
            Move
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
