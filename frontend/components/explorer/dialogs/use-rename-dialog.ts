"use client";

import { ApiError } from "@/lib/api-error";
import { useRenameEntry } from "@/lib/hooks";
import { folderRecovery, relocationConflict } from "@/lib/relocation-error";
import { useEntryName } from "./use-entry-name";

function renameError(error: unknown): string {
  const conflict = folderRecovery(error) ?? relocationConflict(error, "rename");
  if (conflict) return conflict;
  if (error instanceof ApiError) {
    if (error.status === 401) return "Sign in again, then check the folder before retrying the rename.";
    if (error.status === 403) return "You no longer have permission to rename this item.";
    if (error.status === 404) return "This item was not found. Refresh the folder to check its location.";
    if (error.status === 400 || error.status === 422) {
      return "Rename was refused. Check the name and provider support. Shorten long paths, including paths inside folders. For folders, check both locations before retrying.";
    }
  }
  return "Could not confirm the rename. Check the folder before trying again with a shorter, simpler name.";
}

/** One opening for one source. Changing the proposed name also withdraws
 *  any consent to replace an item on an agent. */
export function useRenameDialog(filePath: string, onClose: () => void) {
  const rename = useRenameEntry();
  const agent = filePath.startsWith("agent://");
  const model = useEntryName({
    parent: filePath.slice(0, filePath.lastIndexOf("/")),
    initialName: filePath.split("/").pop() ?? "",
    needsConsent: agent,
    write: (newName) => rename.mutateAsync({ path: filePath, newName }),
    failure: renameError,
    onClose,
  });
  return { ...model, agent };
}
