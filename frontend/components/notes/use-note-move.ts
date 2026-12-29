import { useCallback } from "react";
import { useFileActions, useNotesActions } from "@/lib/hooks";
import { relocationConflict } from "@/lib/relocation-error";
import { ApiError } from "@/lib/api-error";
import type { StorageRoot } from "@/lib/api";
import type { NotesGraphResponse } from "@/lib/notes/types";
import { identityTicket } from "@/lib/identity-epoch";
import { useNotesStore } from "@/lib/notes/store";
import { canMoveInto, computeMovedPath, entryExistsAt } from "@/lib/notes/move";
import { NotePathChangeError, useNotePathChange } from "./use-note-path-change";
import { useDecisionRequest, useErrorNotice } from "@/lib/use-decision-request";
import { useNoteKind } from "./use-note-kind";

/**
 * Both drag and the sidebar picker use the same exclusive move. The graph
 * can warn of a conflict but cannot establish that a destination is free.
 */
export function useNoteMove(root: StorageRoot | null, graph: NotesGraphResponse | undefined) {
  const { decision, confirm, answer: answerDecision } = useDecisionRequest();
  const { error, setError, dismissError } = useErrorNotice();
  const files = useFileActions();
  const notes = useNotesActions();
  const changePath = useNotePathChange();
  const resolveKind = useNoteKind(root?.path ?? null);
  const moveEntry = useCallback(async (sourcePath: string, targetDir: string, isFolder: boolean, displayName: string) => {
    if (!root || !canMoveInto(sourcePath, targetDir)) return;
    if (sourcePath.startsWith("agent://") || targetDir.startsWith("agent://")) {
      setError("Agents don't support moving notes or folders. Copy the files to the new location and verify them before deleting the originals.");
      return;
    }
    const ticket = identityTicket();
    const newPath = computeMovedPath(sourcePath, targetDir);
    const occupied = entryExistsAt(newPath, graph?.notes ?? [], graph?.folders ?? [], root.path);
    if (occupied || graph?.truncated) {
      const proceed = await confirm({
        title: "Move only if available?",
        message: occupied
          ? `The last listing showed an item at “${newPath}”. Move only if the destination is now free?`
          : `The vault listing is incomplete. Move “${displayName}” only if “${newPath}” is free?`,
        confirmLabel: "Move if available",
      });
      if (!proceed || !ticket.current()) return;
    }
    setError(null);
    try {
      const moved = await changePath(sourcePath, newPath, () => files.move({ sourcePath, targetDir, exclusive: true }));
      // The next identity's tabs are not this move's to change.
      if (!ticket.current()) return;
      const movedPath = moved?.path ?? newPath;
      const { closeTab, retargetTab } = useNotesStore.getState();
      if (isFolder) {
        for (const tab of useNotesStore.getState().openTabs) {
          if (tab.path === sourcePath || tab.path.startsWith(`${sourcePath}/`)) closeTab(tab.path);
        }
      } else if (useNotesStore.getState().openTabs.some(tab => tab.path === sourcePath)) {
        const kind = await resolveKind(movedPath);
        if (!ticket.current()) return;
        retargetTab(sourcePath, { path: movedPath, title: displayName, rootId: root.id, kind });
      }
      await notes.refreshGraph(root.id);
    } catch (failure) {
      if (!ticket.current()) return;
      setError(relocationConflict(failure, "move") ?? (failure instanceof NotePathChangeError
        ? failure.message.replace("operation canceled", "move canceled")
        : failure instanceof ApiError ? failure.message : "Operation failed"));
    }
  }, [root, graph, confirm, setError, files, notes, changePath, resolveKind]);

  return { moveEntry, decision, answerDecision, error, dismissError };
}
