"use client";

import { useId } from "react";
import { ExternalLink, History, Link2, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useExplorerStore } from "@/lib/store";
import { friendlyKind } from "@/lib/file-kind";
import { formatDateTime, formatSize } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { cx } from "@/components/ui/styles";
import { FileIcon } from "./file-icon";
import { ExplorerMarkdownPreview, isMarkdownFile } from "./dialogs/file-viewer-dialog";
import { usePreviewPanel } from "./use-preview-panel";
import type { ExplorerOpenOptions, FileEntry } from "./types";

/**
 * The preview panel (docs/design/ui-refresh.md § 5.2): the selected entry's
 * name, kind, size and modification time, Open and Share, its preview, and
 * on a volume that keeps versions a Versions section opening the existing
 * Version history dialog. Beside the folder from 768 px; below that it
 * covers the folder while an entry is selected, with Close preview.
 */
export function PreviewPanel({ entries, onOpen }: { entries: readonly FileEntry[]; onOpen: (entry: FileEntry, options?: ExplorerOpenOptions) => void }) {
  const { selectedPath, setDialog, togglePreview } = useExplorerStore(useShallow((state) => ({
    selectedPath: state.selectedPaths.length === 1 ? state.selectedPaths[0] : null,
    setDialog: state.setDialog,
    togglePreview: state.togglePreview,
  })));
  const entry = selectedPath ? entries.find((candidate) => candidate.path === selectedPath) ?? null : null;
  const { preview, imageUrl, canShare, versions } = usePreviewPanel(selectedPath, entry);
  const versionsHeading = useId();

  const frame = cx(
    "flex w-80 shrink-0 flex-col border-l border-border bg-bg-secondary lg:w-96",
    // Below 768 px it covers the folder, and only while something is selected.
    "max-md:absolute max-md:inset-0 max-md:z-30 max-md:w-full max-md:border-l-0",
    !selectedPath && "max-md:hidden",
  );

  if (!selectedPath) {
    return (
      <aside aria-label="Preview" className={frame}>
        <p className="p-4 text-sm text-text-muted">Select a file to preview</p>
      </aside>
    );
  }

  const fileName = entry?.name ?? selectedPath.split("/").pop() ?? "";
  const markdownFile = isMarkdownFile(fileName);
  const facts = entry
    ? [friendlyKind(entry), entry.type === "file" ? formatSize(entry.size) : null, formatDateTime(entry.modifiedAt)].filter(Boolean)
    : [];

  return (
    <aside aria-label="Preview" className={frame}>
      <div className="flex flex-col gap-3 border-b border-border-subtle p-4">
        <div className="flex items-start gap-3">
          <FileIcon type={entry?.type ?? "file"} mimeType={entry?.mimeType} size={32} className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-body font-medium text-text-primary">{fileName}</h2>
            {facts.length > 0 && <p className="text-meta text-text-muted">{facts.join(" · ")}</p>}
          </div>
          <IconButton aria-label="Close preview" icon={<X size={16} />} onClick={togglePreview} className="md:hidden" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => entry && onOpen(entry)} disabled={!entry}>
            <ExternalLink size={14} aria-hidden="true" /> Open
          </Button>
          {canShare && (
            <Button size="sm" variant="ghost" onClick={() => setDialog("share")}>
              <Link2 size={14} aria-hidden="true" /> Share
            </Button>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {preview?.type === "text" && (
          markdownFile ? (
            <ExplorerMarkdownPreview
              doc={preview.content ?? ""}
              filePath={selectedPath}
              label={`Preview ${fileName}`}
              className="text-xs text-text-secondary"
            />
          ) : (
            <pre className="whitespace-pre-wrap text-xs text-text-secondary">{preview.content}</pre>
          )
        )}
        {preview?.type === "image" && imageUrl && (
          <img src={imageUrl} alt={fileName} className="w-full rounded" />
        )}
        {preview?.type === "metadata" && <p className="text-xs text-text-muted">No preview available</p>}
      </div>
      {versions && (
        <section aria-labelledby={versionsHeading} className="border-t border-border-subtle p-4">
          <h3 id={versionsHeading} className="text-meta font-medium uppercase tracking-wide text-text-muted">Versions</h3>
          <Button size="sm" variant="ghost" className="mt-1 -ml-2" onClick={() => setDialog("versions")}>
            <History size={14} aria-hidden="true" /> Version history
          </Button>
        </section>
      )}
    </aside>
  );
}
