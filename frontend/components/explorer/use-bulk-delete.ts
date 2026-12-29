"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useFileActions } from "@/lib/hooks";
import { useExplorerStore } from "@/lib/store";
import { identityTicket } from "@/lib/identity-epoch";
import { useShallow } from "zustand/react/shallow";

export interface BulkDeleteError {
  path: string;
  error: string;
}

/** Shared bulk-delete state machine. Both entry points retain their own
 * dialog chrome while partial-success selection and error handling stay
 * identical. */
export function useBulkDelete(
  paths: string[],
  callbacks: {
    onFullSuccess: () => void;
    /** The paths the delete removed (all, or some of a partial one). */
    onDeleted?: (deleted: string[]) => void;
  },
) {
  const { clearSelection, setSelectedPaths } = useExplorerStore(useShallow((state) => ({
    clearSelection: state.clearSelection,
    setSelectedPaths: state.setSelectedPaths,
  })));
  const fileActions = useFileActions();
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState(false);
  const [errors, setErrors] = useState<BulkDeleteError[]>([]);

  const deletePaths = async () => {
    setDeleting(true);
    setErrors([]);
    const ticket = identityTicket();
    try {
      const { results } = await fileActions.bulkDelete(paths);
      // Another user or workspace signed in meanwhile: its selection and
      // dialog are not this delete's to change (Appendix A, Identity).
      if (!ticket.current()) return;
      const failed = results.filter((result) => !result.ok);
      const deleted = results.filter((result) => result.ok).map((result) => result.path);
      if (deleted.length > 0) callbacks.onDeleted?.(deleted);

      if (failed.length === 0) {
        clearSelection();
        callbacks.onFullSuccess();
      } else {
        setSelectedPaths(failed.map((failure) => failure.path));
        setErrors(failed.map((failure) => ({
          path: failure.path,
          error: failure.error ?? "Unknown error",
        })));
      }
    } catch (error) {
      if (!ticket.current()) return;
      setErrors([{ path: "", error: (error as Error).message ?? "Couldn't delete" }]);
    } finally {
      // A failed folder or lost response can still mean some children disappeared.
      if (ticket.current()) void queryClient.invalidateQueries({ queryKey: ["files"] });
      setDeleting(false);
    }
  };

  return { deleting, errors, clearErrors: () => setErrors([]), deletePaths };
}
