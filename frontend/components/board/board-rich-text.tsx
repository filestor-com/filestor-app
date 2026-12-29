"use client";

import { useState } from "react";
import { splitImageReferences } from "@/lib/board/upload-queue";
import { cx } from "@/components/ui/styles";

function BoardImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  // Authorized on every request: a lost grant or a removed image shows its
  // description instead of a broken picture.
  if (failed) return <span className="text-meta italic text-text-muted">[Image unavailable: {alt || "image"}]</span>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- private, per-request authorized content
    <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)}
      className="my-1 block max-h-96 max-w-full rounded-[var(--radius-panel)] border border-border-subtle" />
  );
}

/**
 * Issue text with its images (docs/design/board-assets.md, A1b): plain text
 * as written, and each `![alt](board-image:<id>)` reference as the image,
 * read through the authorized content route. Nothing else is interpreted.
 */
export function BoardRichText({ text, assetUrl, className }: { text: string; assetUrl: (assetId: string) => string; className?: string }) {
  const parts = splitImageReferences(text);
  return (
    <div className={cx("whitespace-pre-wrap text-control text-text-primary [overflow-wrap:anywhere]", className)}>
      {parts.map((part, index) => part.kind === "text"
        ? <span key={index}>{part.text}</span>
        // Keyed by its address too: a different image never inherits an
        // earlier one's failure.
        : <BoardImage key={`${index}:${part.assetId}`} src={assetUrl(part.assetId)} alt={part.alt} />)}
    </div>
  );
}
