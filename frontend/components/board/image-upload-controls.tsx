"use client";

import { useId, useRef } from "react";
import { ImagePlus } from "lucide-react";
import { UPLOAD_TYPES, type UploadRefusal } from "@/lib/board/upload-queue";
import { Button } from "@/components/ui/button";
import type { BoardAssetsModel, UploadState } from "./use-board-assets";

const STATE_TEXT: Record<UploadState, string> = {
  queued: "Queued",
  waiting: "Waiting to upload",
  uploading: "Processing: removing location and other metadata…",
  checking: "Checking whether it was uploaded…",
  ready: "Ready · inserted",
  failed: "Failed",
  unknown: "Not confirmed",
};

const REFUSED_TEXT: Record<UploadRefusal, string> = {
  type: "isn't a PNG, JPEG or WebP image",
  size: "is over 10 MiB",
  queue_full: "wasn't queued: up to four images and 50 MiB can wait at once. Add it again when one finishes",
};

/** Files from a paste, if they include images; stops the paste then. */
export function pastedImages(event: React.ClipboardEvent): File[] {
  const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
  if (files.length > 0) event.preventDefault();
  return files;
}

/**
 * Image uploads for one editor (Canvas: AgentData 10): Add image, the
 * per-file queue with its state and Retry/Remove, refused files, and the
 * disclosure that images are re-encoded without metadata.
 */
export function ImageUploadControls({ assets, disabled = false }: {
  assets: BoardAssetsModel;
  /** While the text's own Post or Save is unresolved: an image finishing
   *  then would miss the submitted text, so none can be added or retried. */
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  if (!assets.enabled) return null;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <input ref={inputRef} type="file" accept={UPLOAD_TYPES.join(",")} multiple hidden
          onChange={(event) => { assets.add(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => inputRef.current?.click()}>
          <ImagePlus size={14} aria-hidden="true" /> Add image
        </Button>
        <span className="text-meta text-text-muted">Images are re-encoded and location and other metadata are removed. Up to 10 MiB each.</span>
      </div>
      {assets.items.length > 0 && (
        <ul id={listId} aria-label="Image uploads" className="flex flex-col gap-1">
          {assets.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2 rounded-[var(--radius-button)] border border-border-subtle px-2 py-1 text-meta">
              <span className="min-w-0 flex-1 truncate text-text-primary">{item.name}</span>
              <span role="status" className={item.state === "failed" || item.state === "unknown" ? "text-danger" : item.state === "ready" ? "text-success" : "text-text-muted"}>
                {STATE_TEXT[item.state]}{item.error ? `: ${item.error}` : ""}
              </span>
              {(item.state === "failed" || item.state === "unknown") && (
                <Button size="sm" disabled={disabled} onClick={() => assets.retry(item.id)}>{item.state === "unknown" ? "Check again" : "Retry"}</Button>
              )}
              {item.state !== "ready" && <Button size="sm" variant="ghost" onClick={() => assets.remove(item.id)}>Remove</Button>}
            </li>
          ))}
        </ul>
      )}
      {assets.refused.map((file, index) => (
        <p key={`${file.name}-${index}`} role="status" className="text-meta text-text-muted">{file.name} {REFUSED_TEXT[file.reason]}.</p>
      ))}
      {assets.busy && <p className="text-meta text-text-muted">Posting waits until each image is ready or removed.</p>}
    </div>
  );
}
