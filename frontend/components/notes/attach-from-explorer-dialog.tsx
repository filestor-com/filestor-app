"use client";

import { ChevronRight, File as FileIcon, Folder, Loader2, X } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { formatDate, formatSize } from "@/lib/format";

import { useAttachFromExplorer, type AttachFromExplorerConfirm } from "./use-attach-from-explorer";
export type { AttachFromExplorerConfirm } from "./use-attach-from-explorer";
import { FolderTreePicker } from "@/components/organization/folder-tree-picker";

/**
 * Modal Explorer-style picker for attaching vault files into the active note.
 * Defaults to the note's vault; a root switcher appears when the org has more
 * than one readable root. Cross-root selections lock the copy checkbox on.
 */
export function AttachFromExplorerDialog({
  open,
  onClose,
  noteRootId,
  noteRootPath: _noteRootPath,
  notePath,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  noteRootId: string | null;
  /** Kept for callers; vault boundary uses `noteRootId` vs picker root id. */
  noteRootPath: string;
  /** Active note path — filtered out of selectable files. */
  notePath: string;
  onConfirm: (result: AttachFromExplorerConfirm) => void | Promise<void>;
}) {
  const { readableRoots, pickerRoot, folderRel, setFolderRel, search, setSearch, selected, busy, loading, listError, files, folders, breadcrumbs, toggleFile, copyLocked, effectiveForceCopy, setForceCopy, oversized, copyWarnBytes, error, canAttach, handleAttach, selectRoot, openFolder, removeSelected, footerSummary } = useAttachFromExplorer({ open, noteRootId, notePath, onConfirm, onClose });

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      closeDisabled={busy}
      title="Attach from Explorer"
      className="max-w-3xl"
    >
      <div className="flex flex-col gap-3">
        {readableRoots.length === 0 ? (
          <p className="text-sm text-text-muted">Add a storage root in Storage to attach files.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {readableRoots.length > 1 && (
                <label className="flex items-center gap-1.5 text-text-secondary">
                  <span>Root:</span>
                  <select
                    value={pickerRoot?.id ?? ""}
                    onChange={(e) => selectRoot(e.target.value)}
                    className="rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1 text-text-primary"
                  >
                    {readableRoots.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 basis-48 flex-wrap items-center gap-0.5 text-h2 leading-tight text-text-secondary">
                {breadcrumbs.map((c, i) => (
                  <span key={c.rel} className="flex min-w-0 items-center gap-0.5">
                    {i > 0 && <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-text-muted" />}
                    {i === breadcrumbs.length - 1 ? (
                      <span aria-current="page" className="truncate font-medium text-text-primary">{c.label}</span>
                    ) : (
                      <button type="button" onClick={() => setFolderRel(c.rel)} className="truncate hover:text-text-primary">
                        {c.label}
                      </button>
                    )}
                  </span>
                ))}
              </nav>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter this folder…"
                className="w-40 rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1 text-text-primary"
              />
            </div>

            <div className="grid max-h-[22rem] min-h-[16rem] grid-cols-[11rem_1fr] gap-2 overflow-hidden">
              <div className="flex min-h-0 flex-col gap-2 overflow-hidden">
                {pickerRoot && (
                  <FolderTreePicker
                    root={pickerRoot}
                    value={folderRel}
                    onChange={(rel) => setFolderRel(rel)}
                  />
                )}
                {selected.length > 0 && (
                  <div className="max-h-24 overflow-auto rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary p-2">
                    <div className="mb-1 text-[10px] uppercase tracking-wide text-text-muted">Selected</div>
                    <div className="flex flex-wrap gap-1">
                      {selected.map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          title={f.name}
                          onClick={() => removeSelected(f.path)}
                          className="inline-flex max-w-full items-center gap-1 rounded bg-accent/15 px-1.5 py-0.5 text-[11px] text-text-primary"
                        >
                          <span className="truncate">{f.name}</span>
                          <X size={10} />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="min-h-0 overflow-auto rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary">
                {loading ? (
                  <div className="flex items-center gap-2 p-4 text-xs text-text-muted">
                    <Loader2 size={14} className="animate-spin" /> Loading…
                  </div>
                ) : listError ? (
                  <div className="p-4 text-xs text-danger">{listError}</div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-bg-secondary text-text-muted">
                      <tr>
                        <th className="w-8 px-2 py-1.5 font-medium" />
                        <th className="px-2 py-1.5 font-medium">Name</th>
                        <th className="w-20 px-2 py-1.5 font-medium">Size</th>
                        <th className="w-24 px-2 py-1.5 font-medium">Modified</th>
                      </tr>
                    </thead>
                    <tbody>
                      {folders.map((folder) => (
                        <tr
                          key={folder.path}
                          className="cursor-pointer border-t border-border-subtle hover:bg-bg-hover"
                          onDoubleClick={() => openFolder(folder)}
                        >
                          <td className="px-2 py-1" />
                          <td className="px-2 py-1">
                            <span className="inline-flex items-center gap-1.5">
                              <Folder size={12} className="text-text-muted" />
                              {folder.name}
                            </span>
                          </td>
                          <td className="px-2 py-1 text-text-muted">—</td>
                          <td className="px-2 py-1 text-text-muted">{formatDate(folder.modifiedAt)}</td>
                        </tr>
                      ))}
                      {files.map((file) => {
                        const checked = selected.some((s) => s.path === file.path);
                        return (
                          <tr
                            key={file.path}
                            className={`cursor-pointer border-t border-border-subtle hover:bg-bg-hover ${checked ? "bg-accent/10" : ""}`}
                            onClick={() => toggleFile(file)}
                            onDoubleClick={() => toggleFile(file)}
                          >
                            <td className="px-2 py-1">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleFile(file)}
                                onClick={(e) => e.stopPropagation()}
                                aria-label={`Select ${file.name}`}
                              />
                            </td>
                            <td className="px-2 py-1">
                              <span className="inline-flex items-center gap-1.5">
                                <FileIcon size={12} className="text-text-muted" />
                                {file.name}
                              </span>
                            </td>
                            <td className="px-2 py-1 text-text-muted">{formatSize(file.size)}</td>
                            <td className="px-2 py-1 text-text-muted">{formatDate(file.modifiedAt)}</td>
                          </tr>
                        );
                      })}
                      {folders.length === 0 && files.length === 0 && (
                        <tr>
                          <td colSpan={4} className="px-2 py-6 text-center text-text-muted">
                            This folder is empty.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            <p className="text-[11px] leading-snug text-text-muted">
              {footerSummary}{" "}
              If you publish this note, readers get files you can currently read. On a restricted
              vault, losing access later hides those files. Moving the note can break{" "}
              <code className="text-[10px]">../</code> links — prefer copy if the note may move.
            </p>

            <label
              className={`flex items-center gap-2 text-xs ${copyLocked ? "text-text-muted" : "text-text-secondary"}`}
            >
              <input
                type="checkbox"
                checked={effectiveForceCopy}
                disabled={copyLocked || busy}
                onChange={(e) => setForceCopy(e.target.checked)}
              />
              Copy into this note&apos;s attachments folder
              {copyLocked && <span className="text-text-muted">(required for other vaults)</span>}
            </label>

            {oversized.length > 0 && (
              <div className="rounded border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                {oversized.map((f) => f.name).join(", ")} is over{" "}
                {Math.round(copyWarnBytes / (1024 * 1024))} MB. Open in Explorer to move
                it into this vault first.
              </div>
            )}

            {error && (
              <div className="rounded border border-red-500/40 bg-red-500/5 px-3 py-2 text-xs text-danger">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  if (!busy) onClose();
                }}
                disabled={busy}
                className="rounded-[var(--radius-button)] border border-border px-3 py-1.5 text-xs text-text-secondary hover:bg-bg-hover disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canAttach}
                onClick={() => void handleAttach()}
                className="rounded-[var(--radius-button)] bg-accent px-3 py-1.5 text-xs font-medium text-text-on-accent disabled:opacity-50"
              >
                {busy ? "Attaching…" : `Attach${selected.length ? ` (${selected.length})` : ""}`}
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
