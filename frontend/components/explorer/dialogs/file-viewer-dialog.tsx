"use client";

import { X, Download, ExternalLink, Pencil, Save } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, iconButtonClasses } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { contentUrl } from "@/lib/api";
import { isMarkdownFile } from "@/lib/file-preview";
import { useFileViewer } from "./use-file-viewer";
import { NotePreview } from "@/components/notes/note-preview";
import { resolveAssetUrl as resolveNoteAssetUrl } from "@/lib/notes/assets";

export { isViewable, isMarkdownFile, sanitizeDocumentHtml, type ViewerType } from "@/lib/file-preview";

export function ExplorerMarkdownPreview({
  doc,
  filePath,
  label,
  className = "",
}: {
  doc: string;
  filePath: string;
  label: string;
  className?: string;
}) {
  const lastSlash = filePath.lastIndexOf("/");
  const parentDir = lastSlash === 0 ? "/" : lastSlash > 0 ? filePath.slice(0, lastSlash) : null;
  const resolveAssetUrl = (src: string) => resolveNoteAssetUrl(
    src,
    parentDir,
    (path) => contentUrl(path, { inline: true }),
  );

  return (
    <div aria-label={label} className={className}>
      <NotePreview
        doc={doc}
        graph={null}
        currentRelPath={filePath}
        resolveAssetUrl={resolveAssetUrl}
        interactiveWikilinks={false}
        onOpenPath={() => {}}
        onCreateMissing={() => {}}
        onFollowTag={() => {}}
      />
    </div>
  );
}

interface FileViewerDialogProps {
  open: boolean;
  onClose: () => void;
  filePath: string;
  fileName: string;
  mimeType: string | null;
  canEdit?: boolean;
  initialEditing?: boolean;
}

export function FileViewerDialog({ open, onClose, filePath, fileName, mimeType, canEdit = false, initialEditing = false }: FileViewerDialogProps) {
  const { textContent, draftContent, setDraftContent, editing, saving, htmlContent,
    blobUrl, error, loading, viewerType, saveTextFile, beginEditing, cancelEditing } = useFileViewer({
      open, filePath, mimeType, canEdit, initialEditing,
    });
  const markdownFile = isMarkdownFile(fileName, mimeType);
  const fileContentUrl = contentUrl(filePath);

  if (!open) return null;

  // A modal `Dialog` (§ 3.5): focus moves in and returns to the entry that
  // opened it, and its keys — Escape included — stay in it, so Explorer's
  // shortcuts never act on the folder behind the viewer.
  return (
    <Dialog open onClose={onClose} title={fileName} className="md:max-w-5xl" containKeys restoreFocus>
      <div className="-m-5 flex max-h-[85vh] flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-2">
          <div className="flex min-w-0 items-center gap-2 text-meta text-text-muted">
            <Badge>Preview</Badge>
            {mimeType && <span className="hidden truncate sm:inline" title={mimeType}>{mimeType}</span>}
          </div>
          <div className="flex items-center gap-1">
            {viewerType === "text" && canEdit && (
              editing ? (
                <>
                  <Button variant="ghost" size="sm" onClick={cancelEditing} disabled={saving}>
                    Cancel
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => { void saveTextFile(); }} disabled={saving}>
                    <Save size={14} aria-hidden="true" />
                    {saving ? "Saving..." : "Save"}
                  </Button>
                </>
              ) : (
                <Button variant="ghost" size="sm" onClick={beginEditing} disabled={loading}>
                  <Pencil size={14} aria-hidden="true" />
                  Edit
                </Button>
              )
            )}
            <a
              href={fileContentUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open in new tab"
              title="Open in new tab"
              className={iconButtonClasses()}
            >
              <ExternalLink size={16} aria-hidden="true" />
            </a>
            <a
              href={fileContentUrl}
              download={fileName}
              aria-label="Download"
              title="Download"
              className={iconButtonClasses()}
            >
              <Download size={16} aria-hidden="true" />
            </a>
            <IconButton aria-label="Close" icon={<X size={16} />} onClick={onClose} />
          </div>
        </div>

        {/* Content */}
        <div className="min-h-0 flex-1 overflow-auto">
          {viewerType === "text" && (
            <div className="overflow-auto">
              {loading ? (
                <div className="p-4 text-sm text-text-muted">Loading...</div>
              ) : editing ? (
                markdownFile ? (
                  <div className="grid h-[75vh] grid-cols-1 divide-y divide-border-subtle md:grid-cols-2 md:divide-x md:divide-y-0">
                    <textarea
                      aria-label={`Edit markdown ${fileName}`}
                      value={draftContent}
                      onChange={(event) => setDraftContent(event.target.value)}
                      className="h-full w-full resize-none border-0 bg-bg-primary p-4 font-mono text-sm leading-relaxed text-text-primary outline-none"
                      spellCheck={false}
                    />
                    <ExplorerMarkdownPreview
                      doc={draftContent}
                      filePath={filePath}
                      label={`Preview ${fileName}`}
                      className="overflow-auto bg-bg-secondary p-4 text-sm"
                    />
                  </div>
                ) : (
                  <textarea
                    aria-label={`Edit ${fileName}`}
                    value={draftContent}
                    onChange={(event) => setDraftContent(event.target.value)}
                    className="h-[75vh] w-full resize-none border-0 bg-bg-primary p-4 font-mono text-sm leading-relaxed text-text-primary outline-none"
                    spellCheck={false}
                  />
                )
              ) : (
                markdownFile ? (
                  <ExplorerMarkdownPreview
                    doc={textContent ?? ""}
                    filePath={filePath}
                    label={`Preview ${fileName}`}
                    className="p-4 text-sm"
                  />
                ) : (
                  <pre className="p-4 text-sm leading-relaxed text-text-primary">
                    <code>{textContent}</code>
                  </pre>
                )
              )}
            </div>
          )}

          {viewerType === "image" && blobUrl && (
            <div className="flex items-center justify-center bg-black/10 p-4">
              <img
                src={blobUrl}
                alt={fileName}
                className="max-h-[75vh] max-w-full object-contain"
              />
            </div>
          )}

          {viewerType === "video" && blobUrl && (
            <div className="flex items-center justify-center bg-black p-2">
              <video controls autoPlay className="max-h-[75vh] max-w-full">
                <source src={blobUrl} type={mimeType ?? undefined} />
              </video>
            </div>
          )}

          {viewerType === "audio" && blobUrl && (
            <div className="flex items-center justify-center p-8">
              <audio controls autoPlay className="w-full max-w-md">
                <source src={blobUrl} type={mimeType ?? undefined} />
              </audio>
            </div>
          )}

          {/* PDF: native, or any Office type that fell back to server-side
              conversion (blobUrl is the converted PDF). */}
          {((viewerType === "pdf" || viewerType === "office-pdf") ||
            ((viewerType === "docx" || viewerType === "xlsx") && blobUrl && !htmlContent)) &&
            blobUrl && (
              <iframe
                src={blobUrl}
                className="h-[75vh] w-full"
                title={fileName}
              />
            )}

          {viewerType === "docx" && htmlContent && !loading && (
            // htmlContent is already sanitizeDocumentHtml-passed in
            // renderDocx — see comment on sanitizeDocumentHtml for why.
            <div
              className="prose prose-sm max-w-none p-6 text-text-primary"
              dangerouslySetInnerHTML={{ __html: htmlContent }}
            />
          )}

          {viewerType === "xlsx" && htmlContent && !loading && (
            <div
              className="overflow-auto p-4 [&_table]:border-collapse [&_td]:border [&_td]:border-border-subtle [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:bg-bg-hover [&_th]:px-2 [&_th]:py-1"
              dangerouslySetInnerHTML={{ __html: htmlContent }}
            />
          )}

          {error && !loading && (
            <div className="flex flex-col items-center justify-center gap-2 p-8 text-sm">
              <p className="text-danger">{error}</p>
              <p className="text-text-muted">
                Use the Download button to grab the file directly.
              </p>
            </div>
          )}

          {(viewerType !== "text") && loading && (
            <div className="flex items-center justify-center p-8 text-sm text-text-muted">
              Loading{viewerType === "office-pdf" ? " (server-side conversion may take a few seconds)" : ""}...
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
