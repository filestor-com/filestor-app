import { useCallback } from "react";
import { useFileActions, useNotesActions } from "@/lib/hooks";
import { relocationConflict } from "@/lib/relocation-error";
import { ApiError } from "@/lib/api-error";
import type { StorageRoot } from "@/lib/api";
import { identityTicket } from "@/lib/identity-epoch";
import { useNotesStore } from "@/lib/notes/store";
import { useDecisionRequest, useErrorNotice } from "@/lib/use-decision-request";
import { NotePathChangeError, useNotePathChange } from "./use-note-path-change";

/**
 * Rename and delete for notes and folders. The rename name and the delete
 * confirmation are asked through `decision` (the View renders it with
 * `DecisionDialog`); a failure is left in `error` for an `ErrorBanner`.
 */
export function useNoteEntryActions(root: StorageRoot | null, rootId: string | null) {
  const { decision, confirm, prompt, answer: answerDecision } = useDecisionRequest();
  const { error, setError, dismissError } = useErrorNotice();
  const files = useFileActions();
  const notes = useNotesActions();
  const changePath = useNotePathChange();
  const { closeTab, retargetTab } = useNotesStore();
  const refreshGraphNow = useCallback(async () => {
    if (rootId) await notes.refreshGraph(rootId);
  }, [rootId, notes]);
  const closeTabsUnder = useCallback((prefix: string) => {
    for (const tab of useNotesStore.getState().openTabs) {
      if (tab.path === prefix || tab.path.startsWith(`${prefix}/`)) closeTab(tab.path);
    }
  }, [closeTab]);
  const errMsg = (error: unknown) => error instanceof ApiError || error instanceof NotePathChangeError ? error.message : "Operation failed";

  const renameEntry = useCallback(
    async (path: string, currentName: string, isFolder: boolean, displayName?: string) => {
      // The editable value is the FILE name (renaming by display title would
      // break [[wikilinks]] that resolve by path); when the note's displayed
      // title differs from its filename (e.g. a frontmatter `title:`), say so
      // in the prompt so the filename default isn't surprising.
      const titled = !isFolder && displayName && displayName !== currentName.replace(/\.(md|markdown)$/i, "");
      const ticket = identityTicket();
      const input = await prompt({
        title: isFolder ? "Rename folder" : "Rename note",
        label: titled ? "File name" : "Name",
        message: titled ? `Renames the file behind “${displayName}”.` : undefined,
        initialValue: currentName,
        submitLabel: "Rename",
        requiredMessage: "Enter a name.",
      });
      const next = input?.trim();
      if (!next || !root || !ticket.current()) return;
      setError(null);
      let newName = next;
      if (!isFolder && /\.(md|markdown)$/i.test(currentName) && !/\.(md|markdown)$/i.test(newName)) {
        newName += ".md";
      }
      if (newName === currentName) return;
      const destination = `${path.slice(0, path.lastIndexOf("/") + 1)}${newName}`;
      const agent = path.startsWith("agent://");
      if (agent) {
        const proceed = await confirm({
          title: "Rename on this agent?",
          message: `The agent may replace an existing file or folder at “${destination}”. Check the destination and back up anything you need before continuing.`,
          confirmLabel: "Rename and allow replacement",
          danger: true,
        });
        if (!proceed || !ticket.current()) return;
      }
      try {
        const entry = await changePath(path, destination, () => files.rename({
          path, newName, ...(!agent && { exclusive: true }),
        }));
        // The next identity's tabs are not this rename's to change.
        if (!ticket.current()) return;
        if (isFolder) {
          closeTabsUnder(path); // child paths changed — drop now-stale tabs
        } else {
          const open = useNotesStore.getState().openTabs.find((t) => t.path === path);
          if (open) {
            retargetTab(path, {
              path: entry.path,
              title: newName.replace(/\.(md|markdown)$/i, ""),
              rootId: root.id,
              // A rename keeps the same folder and content, so the kind can't
              // change — carry the open tab's kind across rather than re-reading.
              kind: open.kind,
            });
          }
        }
        await refreshGraphNow();
      } catch (e) {
        if (ticket.current()) setError(relocationConflict(e, "rename") ?? errMsg(e));
      }
    },
    [root, closeTabsUnder, retargetTab, refreshGraphNow, files, prompt, confirm, setError, changePath],
  );

  const deleteEntry = useCallback(
    async (path: string, isFolder: boolean, displayName: string) => {
      const warning = isFolder ? " This removes every note inside it." : "";
      const confirmed = await confirm({
        title: isFolder ? "Delete folder" : "Delete note",
        message: `Delete ${isFolder ? "folder" : "note"} "${displayName}"?${warning}`,
        confirmLabel: "Delete",
        danger: true,
      });
      if (!confirmed) return;
      setError(null);
      try {
        const ticket = identityTicket();
        await files.deleteEntry({ path });
        if (!ticket.current()) return;
        closeTabsUnder(path);
        await refreshGraphNow();
      } catch (e) {
        setError(errMsg(e));
      }
    },
    [closeTabsUnder, refreshGraphNow, files, confirm, setError],
  );

  return { renameEntry, deleteEntry, decision, answerDecision, error, dismissError };
}
