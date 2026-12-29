"use client";

import { useParams } from "next/navigation";
import { Download, FileText } from "lucide-react";
import { usePublicShare } from "./use-public-share";
import { formatDateTime, formatSize } from "@/lib/format";

/**
 * Public share-link landing page. Renders without auth: the token in
 * the URL is the only credential. Shows the filename + expiry, then
 * lets the visitor click Download to follow the API 302 redirect to a
 * fresh R2 presigned URL.
 *
 * Not-found, expired, and revoked all collapse to a single
 * "unavailable" state on the page — the backend doesn't distinguish
 * for anonymous callers, and we don't either, to avoid leaking
 * existence of a token whose secret half is gone.
 */
export default function ShareDownloadPage() {
  const { token } = useParams<{ token: string }>();
  const { state, downloadUrl } = usePublicShare(token);

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg-primary px-4">
      <div className="w-full max-w-md rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-6 shadow-sm">
        {state.kind === "loading" && (
          <p className="text-sm text-text-secondary">Loading share…</p>
        )}

        {state.kind === "unavailable" && (
          <>
            <h1 className="text-lg font-title font-medium text-text-primary">This share isn't available</h1>
            <p className="mt-2 text-sm text-text-secondary">
              The link may have expired, been revoked, or never existed.
              Ask the person who shared it with you for a new link.
            </p>
          </>
        )}

        {state.kind === "ready" && (
          <>
            <div className="flex items-center gap-3">
              <div className="rounded-[var(--radius-input)] bg-bg-primary p-2.5 text-text-primary">
                <FileText size={24} aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-base font-title font-medium text-text-primary" title={state.filename}>
                  {state.filename}
                </h1>
                <p className="mt-0.5 text-xs text-text-muted">
                  {state.size !== null ? formatSize(state.size) : "Size unavailable"}
                  {" · "}
                  {state.expiresAt
                    ? `expires ${formatDateTime(state.expiresAt)}`
                    : "never expires"}
                </p>
              </div>
            </div>

            <a
              href={downloadUrl}
              // Top-level navigation: the browser follows the backend's
              // 302 to the R2 presigned URL without a CORS preflight.
              rel="noopener"
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-[var(--radius-button)] bg-accent px-3 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover"
            >
              <Download size={16} aria-hidden />
              Download
            </a>

            <p className="mt-3 text-xs text-text-muted">
              Powered by Filestor. Files are served from the workspace's
              configured object storage.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
