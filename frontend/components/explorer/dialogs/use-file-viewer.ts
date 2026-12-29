import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useFileActions } from "@/lib/hooks";
import { getViewerType, sanitizeDocumentHtml } from "@/lib/file-preview";

export function useFileViewer({ open, filePath, mimeType, canEdit, initialEditing }: {
  open: boolean;
  filePath: string;
  mimeType: string | null;
  canEdit: boolean;
  initialEditing: boolean;
}) {
  const [textContent, setTextContent] = useState<string | null>(null);
  const [draftContent, setDraftContent] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [htmlContent, setHtmlContent] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const queryClient = useQueryClient();
  const viewerType = getViewerType(mimeType);
  const fileActions = useFileActions();

  useEffect(() => {
    if (!open) {
      setTextContent(null);
      setDraftContent("");
      setEditing(false);
      setSaving(false);
      setHtmlContent(null);
      setError(null);
      setBlobUrl(null);
      return;
    }

    setLoading(true);
    setError(null);
    setEditing(false);
    setSaving(false);

    // The object URL created by THIS effect run is tracked in a local, not
    // read back off `blobUrl`: the cleanup closure captures the value from
    // the render the effect ran in (still the PREVIOUS one, null on first
    // open), so revoking off state frees the wrong URL and leaks the
    // current one on every file switch.
    // EVERY async handler below is guarded by `cancelled`, not just the blob
    // one. These fetches routinely outlive the file the user is looking at:
    // open a large .docx, switch to another file before it resolves, and an
    // unguarded `setHtmlContent` renders document A inside viewer B. Same for
    // the text body, the error banner, and `setLoading(false)` clearing B's
    // spinner because A finished.
    let cancelled = false;
    let objectUrl: string | null = null;
    const ifLive = <T,>(fn: (value: T) => void) => (value: T) => { if (!cancelled) fn(value); };
    const showBlob = ifLive<Blob>((blob) => {
      objectUrl = URL.createObjectURL(blob);
      setBlobUrl(objectUrl);
    });
    const doneLoading = () => { if (!cancelled) setLoading(false); };

    // inline:true for every in-dialog fetch — see api.ts comment. Top-level
    // Open/Download anchors below still use the 302 fast path.
    if (viewerType === "text") {
      fileActions.content(filePath, { inline: true })
        .then((res) => res.text())
        .then(ifLive<string>((text) => {
          setTextContent(text);
          setDraftContent(text);
          setEditing(canEdit && initialEditing);
        }))
        .catch(ifLive(() => setTextContent("Error loading file")))
        .finally(doneLoading);
    } else if (viewerType === "image" || viewerType === "video" || viewerType === "audio" || viewerType === "pdf") {
      fileActions.content(filePath, { inline: true })
        .then((res) => res.blob())
        .then(showBlob)
        .catch(ifLive(() => setBlobUrl(null)))
        .finally(doneLoading);
    } else if (viewerType === "docx") {
      renderDocx(fileActions, filePath)
        .then(ifLive<string>((html) => setHtmlContent(html)))
        .catch(() => fetchOfficePdf(fileActions, filePath).then(showBlob))
        .catch(ifLive<Error>((err) => setError(err.message ?? "Couldn't render this document")))
        .finally(doneLoading);
    } else if (viewerType === "xlsx") {
      renderXlsx(fileActions, filePath)
        .then(ifLive<string>((html) => setHtmlContent(html)))
        .catch(() => fetchOfficePdf(fileActions, filePath).then(showBlob))
        .catch(ifLive<Error>((err) => setError(err.message ?? "Couldn't render this spreadsheet")))
        .finally(doneLoading);
    } else if (viewerType === "office-pdf") {
      fileActions.previewPdf(filePath)
        .then((res) => res.blob())
        .then(showBlob)
        .catch(ifLive<Error>((err) => setError(err.message ?? "Couldn't convert this file for preview")))
        .finally(doneLoading);
    } else {
      setLoading(false);
    }

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setBlobUrl(null);
    };
  }, [open, filePath, viewerType, canEdit, initialEditing, fileActions]);

  async function saveTextFile(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      await fileActions.updateText(filePath, draftContent);
      setTextContent(draftContent);
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ["files"] });
      void queryClient.invalidateQueries({ queryKey: ["preview", filePath] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save this file");
    } finally {
      setSaving(false);
    }
  }

  function beginEditing() {
    setDraftContent(textContent ?? ""); setEditing(true); setError(null);
  }
  function cancelEditing() {
    setDraftContent(textContent ?? ""); setEditing(false); setError(null);
  }
  return { textContent, draftContent, setDraftContent, editing, saving, htmlContent,
    blobUrl, error, loading, viewerType, saveTextFile, beginEditing, cancelEditing };
}

// --- Lazy-loaded renderers ------------------------------------------------

/** Server-side LibreOffice fallback for docx/xlsx when the client-side
 *  renderer throws (corrupt file, unsupported feature, etc). */
type FileActions = ReturnType<typeof useFileActions>;

async function fetchOfficePdf(files: FileActions, filePath: string): Promise<Blob> {
  const res = await files.previewPdf(filePath);
  return res.blob();
}


async function renderDocx(files: FileActions, filePath: string): Promise<string> {
  // Lazy-load mammoth so the ~80KB lib only ships when someone actually
  // previews a Word document. inline=true so R2/S3 files stream through the
  // backend instead of 302-ing to a presigned URL the credentialed fetch
  // can't follow cross-origin.
  const [{ default: mammoth }, res] = await Promise.all([
    import("mammoth"),
    files.content(filePath, { inline: true }),
  ]);
  const buf = await res.arrayBuffer();
  const result = await mammoth.convertToHtml({ arrayBuffer: buf });
  return sanitizeDocumentHtml(result.value);
}

async function renderXlsx(files: FileActions, filePath: string): Promise<string> {
  // Lazy-load xlsx (SheetJS, ~150KB). Render the FIRST sheet as HTML.
  // See renderDocx for why inline=true.
  const [xlsxMod, res] = await Promise.all([
    import("xlsx"),
    files.content(filePath, { inline: true }),
  ]);
  const buf = await res.arrayBuffer();
  const workbook = xlsxMod.read(buf, { type: "array" });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return "<p>Spreadsheet has no sheets.</p>";
  const sheet = workbook.Sheets[firstSheetName];
  const html = xlsxMod.utils.sheet_to_html(sheet);
  // sheet_to_html wraps in <table>; prepend sheet name + sheet tabs if there
  // are multiple sheets so the user knows what they're seeing.
  const composed = workbook.SheetNames.length === 1
    ? html
    : (() => {
        const tabs = workbook.SheetNames
          .map((n, i) => `<span style="padding:2px 8px;border-bottom:${i === 0 ? "2px solid currentColor" : "1px solid transparent"}">${n}</span>`)
          .join("");
        return `<div style="margin-bottom:8px;color:#666">Sheets: ${tabs}</div>${html}`;
      })();
  return sanitizeDocumentHtml(composed);
}
