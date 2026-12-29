"use client";

import { useEffect, useState } from "react";
import { useFileActions, useFilePreview, useRoots } from "@/lib/hooks";
import { useExplorerStore } from "@/lib/store";
import { useShareEntry } from "@/components/share/use-share-entry";
import type { FileEntry } from "./types";

/**
 * The preview panel's ViewModel (docs/design/ui-refresh.md § 5.2): the
 * selected file's preview (text, or an image read inline as a blob), whether
 * it can be shared from here (editors, or a viewer's own links), and whether
 * its volume keeps versions — S3 only: R2 has no version history and agent
 * volumes none at all (`docs/security.md`, Data, storage and access), so no
 * versioning state is requested (Appendix A, Data visibility). A folder has
 * no preview to read.
 */
export function usePreviewPanel(path: string | null, entry: FileEntry | null) {
  const isFolder = entry?.type === "directory";
  const filePath = path && !isFolder ? path : null;
  const { data: preview } = useFilePreview(filePath);
  const fileActions = useFileActions();
  const currentRootId = useExplorerStore((state) => state.currentRootId);
  const { data: roots } = useRoots();
  const provider = currentRootId ? roots?.find((root) => root.id === currentRootId)?.provider ?? null : null;
  const { canShare } = useShareEntry(filePath);
  const [image, setImage] = useState<{ path: string; url: string } | null>(null);
  const previewType = preview?.type;

  useEffect(() => {
    if (!filePath || previewType !== "image") return;
    // `inline: true` is required — without it the backend 302s to a
    // presigned R2/S3 URL and this credentialed fetch can't follow the
    // cross-origin redirect. The object URL is tracked here, so the cleanup
    // revokes this effect's own URL; a selection change aborts the read.
    const controller = new AbortController();
    let objectUrl: string | null = null;
    fileActions.content(filePath, { inline: true, signal: controller.signal })
      .then((response) => response.blob())
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setImage({ path: filePath, url: objectUrl });
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setImage(null);
    };
  }, [filePath, previewType, fileActions]);

  return {
    preview: filePath ? preview : undefined,
    imageUrl: image && image.path === filePath ? image.url : null,
    canShare: filePath !== null && canShare,
    versions: filePath !== null && provider === "s3",
  };
}
