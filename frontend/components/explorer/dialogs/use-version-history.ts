import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { FileVersion } from "@/lib/api";
import { useAppSession } from "@/lib/auth-client";
import { canEditFiles, effectiveWorkspaceRole } from "@/lib/permissions";
import { useFileActions } from "@/lib/hooks";
import { noteSaverScope } from "@/lib/notes/saver-registry";
import { IdentityChangedError, identityTicket } from "@/lib/identity-epoch";
import { useNotesStore } from "@/lib/notes/store";

export function useVersionHistory(open: boolean, filePath: string | null) {
  const queryClient = useQueryClient();
  const fileActions = useFileActions();
  const [versions, setVersions] = useState<FileVersion[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "unsupported" | "error">("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [owner, setOwner] = useState({ open, filePath });
  const belongsToSelection = owner.open === open && owner.filePath === filePath;

  const generation = useRef(0);
  const request = useRef(0);
  const canRestore = canEditFiles(effectiveWorkspaceRole(useAppSession()));
  const latest = useRef({ open, filePath, canRestore });
  latest.current = { open, filePath, canRestore };
  const isCurrent = (token: number) => generation.current === token &&
    latest.current.open && latest.current.filePath === filePath;

  const load = useCallback(async (token: number) => {
    if (!filePath || !isCurrent(token)) return;
    const requestId = ++request.current;
    const current = () => isCurrent(token) && request.current === requestId;
    setState("loading");
    setErrorMessage(null);
    try {
      const res = await fileActions.versions(filePath);
      if (!current()) return;
      // Backend returns `supported: false` for agent-backed roots
      // (200, not 4xx). Reading the shape avoids coupling the UI to
      // an error-message substring.
      if (res.supported === false) {
        setVersions([]);
        setState("unsupported");
        return;
      }
      setVersions(res.versions);
      setState("idle");
    } catch (err) {
      if (!current()) return;
      setState("error");
      setErrorMessage((err as Error).message ?? "Couldn't load versions");
    }
  }, [filePath, fileActions]);

  useEffect(() => {
    const token = ++generation.current;
    setVersions([]);
    setBusy(null);
    setErrorMessage(null);
    setState("loading");
    setOwner({ open, filePath });
    if (open) void load(token);
    return () => { generation.current++; };
  }, [open, load]);

  const replaceContent = async (token: number, mutate: () => Promise<unknown>) => {
    if (!filePath) return;
    // This identity's saver scope, and the identity itself: once another user
    // or workspace signs in during the drain, nothing reads its store or
    // touches its query cache (Appendix A, Identity).
    const ticket = identityTicket();
    const registry = noteSaverScope();
    if (registry.hasMountedSaver(filePath)) throw new Error("Close this note's editor before restoring a version.");
    const release = await registry.pauseForDeletion([filePath]);
    if (!ticket.current()) {
      release([]);
      throw new IdentityChangedError();
    }
    try {
      if (registry.getDraft(filePath) || useNotesStore.getState().dirtyPaths.includes(filePath)) {
        throw new Error("Save your unsaved note changes before restoring a version.");
      }
      await queryClient.cancelQueries({ queryKey: ["note-content", filePath], exact: true });
      if (!ticket.current() || !latest.current.canRestore || !isCurrent(token)) return;
      await mutate();
      if (!ticket.current()) return;
      queryClient.removeQueries({ queryKey: ["note-content", filePath], exact: true });
      void queryClient.invalidateQueries({ queryKey: ["files"] });
    } finally {
      release([]);
    }
  };

  const handleRestore = async (versionId: string) => {
    const token = generation.current;
    if (!latest.current.canRestore || !filePath || !belongsToSelection || !isCurrent(token)) return;
    setBusy(versionId);
    setErrorMessage(null);
    try {
      await replaceContent(token, () => fileActions.restore(filePath, versionId));
      if (isCurrent(token)) await load(token);
    } catch (err) {
      if (isCurrent(token)) setErrorMessage((err as Error).message ?? "Couldn't restore version");
    } finally {
      if (isCurrent(token)) setBusy(null);
    }
  };

  const handleUndelete = async () => {
    const token = generation.current;
    if (!latest.current.canRestore || !filePath || !belongsToSelection || !isCurrent(token)) return;
    setBusy("undelete");
    setErrorMessage(null);
    try {
      await replaceContent(token, () => fileActions.undelete(filePath));
      if (isCurrent(token)) await load(token);
    } catch (err) {
      if (isCurrent(token)) setErrorMessage((err as Error).message ?? "Couldn't undelete");
    } finally {
      if (isCurrent(token)) setBusy(null);
    }
  };

  // Pick the version S3 reports as current rather than versions[0]. Our
  // newest-first sort is by lastModified, and S3 timestamps round to the
  // second — a sibling version with an identical timestamp can sort
  // ahead of the live delete marker, hiding the Undelete CTA for a file
  // that IS currently deleted.
  const currentVersion = versions.find((v) => v.isCurrent);
  const currentIsDeleted = currentVersion?.isDeleteMarker === true;

  return {
    versions: belongsToSelection ? versions : [],
    state: belongsToSelection ? state : "loading" as const,
    errorMessage: belongsToSelection ? errorMessage : null,
    busy: belongsToSelection ? busy : null,
    currentIsDeleted: belongsToSelection && currentIsDeleted,
    canRestore, handleRestore, handleUndelete,
  };
}
