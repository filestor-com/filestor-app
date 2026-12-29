"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { FolderTreePicker } from "./folder-tree-picker";
import type { StorageRoot } from "@/lib/api";

interface AclGrantDialogProps {
  open: boolean;
  onClose: () => void;
  /** Roots the caller can grant access to. */
  roots: StorageRoot[];
  groupName: string;
  busy: boolean;
  onSubmit: (args: { rootId: string; path: string }) => Promise<void>;
}

export function AclGrantDialog({ open, onClose, roots, groupName, busy, onSubmit }: AclGrantDialogProps) {
  const [rootId, setRootId] = useState<string>("");
  const [path, setPath] = useState<string>("");
  const [error, setError] = useState<string>("");

  // Reset state every time the dialog re-opens. Without this, switching
  // groups would carry over the previous selection.
  useEffect(() => {
    if (open) {
      setRootId(roots[0]?.id ?? "");
      setPath("");
      setError("");
    }
  }, [open, roots]);

  const selectedRoot = roots.find((r) => r.id === rootId);

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!rootId) {
      setError("Pick a storage root.");
      return;
    }
    setError("");
    try {
      await onSubmit({ rootId, path });
    } catch (err) {
      setError((err as Error).message ?? "Failed to grant access");
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={`Grant access to ${groupName}`}>
      <form onSubmit={handleSubmit} className="grid gap-4">
        <Select
          label="Storage root"
          value={rootId}
          onChange={(e) => {
            setRootId(e.target.value);
            setPath("");
          }}
          className="w-full"
          required
        >
          <option value="">Select root…</option>
          {roots.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>

        <div className="block text-sm text-text-secondary">
          <span className="mb-1 block">Folder</span>
          {selectedRoot ? (
            <FolderTreePicker root={selectedRoot} value={path} onChange={setPath} />
          ) : (
            <div className="rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary p-3 text-xs text-text-muted">
              Pick a storage root above to browse its folders.
            </div>
          )}
          <p className="mt-1 text-xs text-text-muted">
            Selected: <span className="font-mono">{path ? `/${path}` : "(whole root)"}</span>
          </p>
        </div>

        <p className="text-xs text-text-muted">
          Members get <strong>read</strong> access to this folder when the root is restricted. Whether
          they can edit is decided by their organization role, not by this grant.
        </p>

        {error && <p className="text-xs text-red-600">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={busy || !rootId}>
            {busy ? "Granting…" : "Grant access"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
