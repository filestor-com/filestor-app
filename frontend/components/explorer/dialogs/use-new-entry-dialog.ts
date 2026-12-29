"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { CreateEntryRequest } from "@filestor/shared/contracts";
import { useFileActions } from "@/lib/hooks";
import { ApiError } from "@/lib/api-error";
import { identityTicket } from "@/lib/identity-epoch";
import { assertWorkspaceNotDraining } from "@/lib/workspace-drain";
import { useEntryName } from "./use-entry-name";

function createError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409 && error.code === null) return "A file or folder with this name already exists. Choose another name.";
    if (error.status === 403) return "You no longer have permission to create items here.";
    if (error.status === 404) return "Folder not found. Refresh and choose an existing folder.";
    if (error.status === 400 || error.status === 422) return "Creation was refused. Try a shorter name or check which characters your storage supports.";
  }
  return "Could not confirm creation. Check the folder before trying again with a shorter, simpler name.";
}

export function useNewEntryDialog(parentPath: string, type: CreateEntryRequest["type"], onClose: () => void) {
  const client = useQueryClient();
  const files = useFileActions();
  return useEntryName({
    parent: parentPath, initialName: "", marker: type === "directory", onClose,
    failure: createError,
    async write(name) {
      assertWorkspaceNotDraining();
      const owner = identityTicket();
      try {
        // Start immediately. A paused or retried mutation could land later
        // after the dialog closed or under a different workspace.
        await files.create({ parentPath, name, type, exclusive: true });
      } finally {
        // Even a lost response can mean a successful write.
        if (owner.current()) void client.invalidateQueries({ queryKey: ["files"] });
      }
    },
  });
}
