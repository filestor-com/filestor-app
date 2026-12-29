"use client";

import { useState } from "react";
import { joinStoragePath } from "@filestor/shared/paths";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { VersionHistory } from "./versions-dialog";

/** Why a typed name can't name a file in this folder, or null when it can. */
function nameError(name: string): string | null {
  if (!name.trim()) return "Enter the deleted file's name.";
  if (name.includes("/")) return "Enter only the file's name, without a folder.";
  if (name === "." || name === "..") return "Enter a file name.";
  return null;
}

/**
 * Restore a deleted file (FIX-16). A deleted file isn't listed, so the
 * explorer can't offer its Version history; this dialog asks for its name in
 * the open folder, then shows that path's version history, where the
 * existing Undelete (and Restore) commands bring it back. Loading, undelete
 * and cache refresh are `useVersionHistory`'s, as in the Version history
 * dialog. A new opening, or another folder, starts again at the name.
 */
export function RestoreDeletedDialog({
  open,
  onClose,
  folderPath,
}: {
  open: boolean;
  onClose: () => void;
  folderPath: string;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [filePath, setFilePath] = useState<string | null>(null);
  const [owner, setOwner] = useState({ open, folderPath });
  if (owner.open !== open || owner.folderPath !== folderPath) {
    setOwner({ open, folderPath });
    setName("");
    setError(null);
    setFilePath(null);
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const problem = nameError(name);
    setError(problem);
    if (!problem) setFilePath(joinStoragePath(folderPath, name));
  };

  return (
    <Dialog open={open} onClose={onClose} title="Restore a deleted file">
      {filePath ? (
        <div className="space-y-3">
          <VersionHistory open={open} filePath={filePath} lookup />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setFilePath(null)}>Try another name</Button>
            <Button variant="secondary" size="sm" onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3" noValidate>
          <p className="text-sm text-text-secondary">
            Deleted files aren&apos;t listed. Enter the name of a file that was deleted from this folder to
            see its versions and undelete it.
          </p>
          <Input
            autoFocus
            label="File name"
            placeholder="report.pdf"
            value={name}
            error={error ?? undefined}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            className="w-full"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm">Find</Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
