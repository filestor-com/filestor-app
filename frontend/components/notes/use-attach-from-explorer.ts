"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError } from "@/lib/api-error";
import type { FileEntry, StorageRoot } from "@/lib/api";
import { useFileActions, useNotesActions, useRoots } from "@/lib/hooks";
import { ATTACH_COPY_WARN_BYTES, attachFooterSummary, joinRootRelative, relativeUnderRoot, type AttachFileRef } from "@/lib/notes/attach";
import { AttachInsertError } from "@/lib/notes/insert-attach";

export type AttachFromExplorerConfirm = {
  files: AttachFileRef[];
  forceCopy: boolean;
};

export function useAttachFromExplorer({ open, noteRootId, notePath, onConfirm, onClose }: {
  open: boolean;
  noteRootId: string | null;
  notePath: string;
  onConfirm: (result: AttachFromExplorerConfirm) => void | Promise<void>;
  onClose: () => void;
}) {
  const { data: roots } = useRoots();
  const fileActions = useFileActions();
  const notesActions = useNotesActions();
  const readableRoots = roots ?? [];

  const [pickerRootId, setPickerRootId] = useState<string | null>(noteRootId);
  const [folderRel, setFolderRel] = useState("");
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [copyWarnBytes, setCopyWarnBytes] = useState(ATTACH_COPY_WARN_BYTES);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<AttachFileRef[]>([]);
  const [forceCopy, setForceCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickerRoot: StorageRoot | null = useMemo(() => {
    if (!readableRoots.length) return null;
    return readableRoots.find((r) => r.id === pickerRootId) ?? readableRoots[0] ?? null;
  }, [readableRoots, pickerRootId]);

  const browsePath = useMemo(() => {
    if (!pickerRoot) return null;
    return joinRootRelative(pickerRoot.path, folderRel);
  }, [pickerRoot, folderRel]);

  const sameRoot = Boolean(pickerRoot && pickerRoot.id === noteRootId);
  const copyLocked = !sameRoot;
  const effectiveForceCopy = copyLocked || forceCopy;

  const noteRoot = useMemo(
    () => readableRoots.find((r) => r.id === noteRootId) ?? null,
    [readableRoots, noteRootId],
  );

  // Reset state when opening / when the note's vault changes.
  useEffect(() => {
    if (!open) return;
    setPickerRootId(noteRootId);
    setFolderRel("");
    setSearch("");
    setSelected([]);
    setForceCopy(false);
    setError(null);
    setListError(null);
  }, [open, noteRootId]);

  // Soft refuse follows MAX_UPLOAD_BYTES, clamped to the agent protocol cap
  // when the note vault or any selected file is agent-backed.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void notesActions.resolveAttachCopyWarnBytes({
      paths: [noteRoot?.path, pickerRoot?.path, ...selected.map((f) => f.path)],
    }).then((bytes) => {
      if (!cancelled) setCopyWarnBytes(bytes);
    });
    return () => {
      cancelled = true;
    };
  }, [open, noteRoot?.path, pickerRoot?.path, selected, notesActions]);

  useEffect(() => {
    if (!open || !browsePath) return;
    let cancelled = false;
    setLoading(true);
    setListError(null);
    void fileActions
      .list(browsePath, "name", "asc")
      .then((list) => {
        if (!cancelled) setEntries(list);
      })
      .catch((e) => {
        if (!cancelled) {
          setEntries([]);
          setListError(e instanceof ApiError ? e.message : "Failed to list files");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, browsePath, fileActions]);

  const files = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries
      .filter((e) => e.type !== "directory")
      .filter((e) => e.path !== notePath)
      .filter((e) => !q || e.name.toLowerCase().includes(q));
  }, [entries, notePath, search]);

  const folders = useMemo(
    () => entries.filter((e) => e.type === "directory"),
    [entries],
  );

  const breadcrumbs = useMemo(() => {
    if (!pickerRoot) return [];
    if (!folderRel) return [{ label: pickerRoot.name, rel: "" }];
    const parts = folderRel.split("/");
    const crumbs = [{ label: pickerRoot.name, rel: "" }];
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      crumbs.push({ label: part, rel: acc });
    }
    return crumbs;
  }, [pickerRoot, folderRel]);

  const toggleFile = useCallback((entry: FileEntry) => {
    setSelected((prev) => {
      const exists = prev.some((f) => f.path === entry.path);
      if (exists) return prev.filter((f) => f.path !== entry.path);
      return [
        ...prev,
        {
          path: entry.path,
          name: entry.name,
          mimeType: entry.mimeType,
          size: entry.size,
        },
      ];
    });
  }, []);

  const oversized = useMemo(() => {
    if (!effectiveForceCopy) return [] as AttachFileRef[];
    return selected.filter((f) => (f.size ?? 0) > copyWarnBytes);
  }, [effectiveForceCopy, selected, copyWarnBytes]);

  const canAttach = selected.length > 0 && !busy && oversized.length === 0;

  const handleAttach = async () => {
    if (!canAttach) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm({ files: selected, forceCopy: effectiveForceCopy });
      onClose();
    } catch (e) {
      if (e instanceof AttachInsertError) setSelected(e.retryFiles);
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Attach failed");
    } finally {
      setBusy(false);
    }
  };

  const selectRoot = (id: string) => {
    setPickerRootId(id);
    setFolderRel("");
    setSelected([]);
  };
  const openFolder = (folder: FileEntry) => {
    if (!pickerRoot) return;
    setFolderRel(relativeUnderRoot(folder.path, pickerRoot.path) ?? folder.name);
  };
  const removeSelected = (path: string) => setSelected(prev => prev.filter(file => file.path !== path));
  const footerSummary = attachFooterSummary({ sameRoot, forceCopy: effectiveForceCopy, fileCount: selected.length });

  return { readableRoots, pickerRoot, folderRel, setFolderRel, search, setSearch, selected, busy, loading, listError, files, folders, breadcrumbs, toggleFile, copyLocked, effectiveForceCopy, setForceCopy, oversized, copyWarnBytes, error, canAttach, handleAttach, selectRoot, openFolder, removeSelected, footerSummary };
}
