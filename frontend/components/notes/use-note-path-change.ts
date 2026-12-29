import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { noteSaverScope } from "@/lib/notes/saver-registry";
import { IdentityChangedError, identityTicket } from "@/lib/identity-epoch";
import { useNotesStore } from "@/lib/notes/store";

const under = (candidate: string, path: string) => candidate === path || candidate.startsWith(`${path}/`);
export class NotePathChangeError extends Error {}

/** Shared lifecycle for Notes rename and move; callers own prompts and labels. */
export function useNotePathChange() {
  const queryClient = useQueryClient();
  return useCallback(async <T,>(source: string, destination: string, mutate: () => Promise<T>): Promise<T> => {
    const dirty = (base: string) => useNotesStore.getState().dirtyPaths.some(path => under(path, base));
    const ticket = identityTicket();
    // Every step acts on this identity's saver scope: after a user or
    // workspace change, the release below touches only the discarded scope,
    // never the next identity's drafts.
    const registry = noteSaverScope();
    const failed = () => new NotePathChangeError("Couldn't save your latest changes — operation canceled. Try again once the note saves.");
    if (!await registry.flush(source) || dirty(source)) throw failed();
    if (!ticket.current()) throw new IdentityChangedError();
    const finish = await registry.pauseForPathChange(source, destination);
    let succeeded = false;
    try {
      // A new edit may have arrived while the initial flush was settling.
      if (!ticket.current()) throw new IdentityChangedError();
      if (dirty(source) || registry.hasDrafts(source)) throw failed();
      if (dirty(destination) || registry.hasDrafts(destination)) {
        throw new NotePathChangeError("The destination has unsaved changes. Save or copy them before choosing another destination.");
      }
      const result = await mutate();
      succeeded = true;
      return result;
    } finally {
      finish(succeeded);
      // After an identity change the caches and tabs are the next identity's.
      if (succeeded && ticket.current()) {
        queryClient.removeQueries({ predicate: query => query.queryKey[0] === "note-content" &&
          typeof query.queryKey[1] === "string" &&
          (under(query.queryKey[1], source) || under(query.queryKey[1], destination)) });
        const state = useNotesStore.getState();
        for (const tab of state.openTabs) {
          if (under(tab.path, destination) && !under(tab.path, source)) state.closeTab(tab.path);
        }
      }
    }
  }, [queryClient]);
}
