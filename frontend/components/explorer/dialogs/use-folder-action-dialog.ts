import { useLayoutEffect, useRef, useState } from "react";
import type { StorageRoot } from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import { useCopyEntry, useMoveEntry, useRoots } from "@/lib/hooks";
import { identityTicket } from "@/lib/identity-epoch";
import { folderRecovery, relocationConflict } from "@/lib/relocation-error";
import { findOwningRoot } from "@/lib/roots";

export type FolderAction = "move" | "copy";

export function useFolderActionRoot(paths: string[]) {
  const { data: roots = [] } = useRoots();
  const root = findOwningRoot(roots, paths[0]);
  if (!root || (root.provider !== "r2" && root.provider !== "s3")) return null;
  return paths.every((path) => findOwningRoot(roots, path)?.id === root.id) ? root : null;
}

function failureMessage(action: FolderAction, error: unknown): string {
  const recovery = folderRecovery(error);
  if (recovery) return recovery;
  if (action === "copy") {
    if (error instanceof ApiError && error.status === 409 && error.code === null) {
      return "An item already exists at the destination. Check both folders for partially copied items before retrying.";
    }
    return "Copy failed. Check the destination before trying again.";
  }
  const conflict = relocationConflict(error, "move");
  if (conflict) return conflict;
  if (error instanceof ApiError && error.status === 400) {
    return "This move may be unsupported. Check both folders and choose another destination.";
  }
  return "Move failed. Check both folders for partially copied items before trying again.";
}

/** One open dialog for a single selection, action, root and identity. */
export function useFolderActionDialog(
  action: FolderAction, selection: string[], root: StorageRoot | null, onClose: () => void,
) {
  // Keep the queue through its own progress. A remount (including a new
  // opening) always starts with just the remaining selected entries.
  const [paths] = useState(selection);
  const copy = useCopyEntry();
  const [identity] = useState(identityTicket);
  const [relativePath, setRelativePath] = useState("");
  const [completed, setCompleted] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(false);
  // Only this live form may keep its queue when a move consumes a row.
  const move = useMoveEntry(() => active.current ? paths : null);

  // Unmounting or closing stops the queue even if the current write lands later.
  useLayoutEffect(() => () => { active.current = false; }, []);
  function close() {
    active.current = false;
    onClose();
  }

  const targetDir = root && relativePath ? `${root.path}/${relativePath}` : root?.path;
  const targetInvalid = !targetDir || paths.slice(completed).some((path) => (
    targetDir === path ||
    targetDir.startsWith(`${path}/`) ||
    (action === "move" && path.slice(0, path.lastIndexOf("/")) === targetDir)
  ));

  async function submit() {
    if (active.current || !identity.current() || !targetDir || targetInvalid) return;
    active.current = true;
    setSubmitting(true);
    setError(null);
    const mutation = action === "move" ? move : copy;
    for (let i = completed; i < paths.length; i++) {
      const sourcePath = paths[i];
      try {
        await mutation.mutateAsync({ sourcePath, targetDir });
      } catch (err) {
        if (!active.current || !identity.current()) return;
        active.current = false;
        setSubmitting(false);
        // Successfully moved sources no longer exist at their original paths.
        if (action === "move") setCompleted(i);
        const name = sourcePath.slice(sourcePath.lastIndexOf("/") + 1);
        setError(`“${name}” — ${failureMessage(action, err)}`);
        return;
      }
      if (!active.current || !identity.current()) return;
    }
    close();
  }

  return { relativePath, setRelativePath, completed, total: paths.length, submitting, targetInvalid, error, submit, close };
}
