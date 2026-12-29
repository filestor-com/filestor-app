"use client";

import { useVersionHistory } from "./use-version-history";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { formatDateTime, formatSize } from "@/lib/format";

/**
 * Per-file version history. Lists every version (newest first) and a
 * delete marker if the file is currently deleted. File editors can restore earlier
 * versions or undelete the current marker on supported storage.
 */
export function VersionsDialog({
  open,
  onClose,
  filePath,
}: {
  open: boolean;
  onClose: () => void;
  filePath: string | null;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Version history">
      <div className="space-y-3">
        <VersionHistory open={open} filePath={filePath} />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1.5 text-sm font-medium text-text-secondary hover:bg-bg-hover"
          >
            Close
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * The version history of one path, without its dialog: the Version history
 * dialog's body, and the second step of Restore a deleted file (FIX-16),
 * where `lookup` words the empty and not-deleted states for a typed name.
 */
export function VersionHistory({
  open,
  filePath,
  lookup = false,
}: {
  open: boolean;
  filePath: string | null;
  lookup?: boolean;
}) {
  const { versions, state, errorMessage, busy, canRestore, currentIsDeleted, handleRestore, handleUndelete } = useVersionHistory(open, filePath);

  return (
    <>
      {filePath && (
        <p className="text-xs text-text-muted">
          <span className="font-mono">{filePath}</span>
        </p>
      )}

      {errorMessage && (
        <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
          {errorMessage}
        </div>
      )}

      {state === "loading" && (
        <p className="text-sm text-text-secondary">Loading versions…</p>
      )}

      {state === "unsupported" && (
        <p className="rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-3 text-sm text-text-secondary">
          Version history isn't available for this file's storage backend. Only S3 roots with bucket
          versioning keep file versions; Cloudflare R2 and agent-backed roots don't.
        </p>
      )}

      {state === "idle" && versions.length === 0 && (
        <p className="rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-3 text-sm text-text-secondary">
          {lookup
            ? "No file with this name has versions in this folder. Check the name: it must match exactly, including capital letters."
            : "No version history yet. Versioning may have been enabled after this file was created — every change from now on will create a new version."}
        </p>
      )}

      {!canRestore && state === "idle" && versions.length > 0 && (
        <p className="text-sm text-text-secondary">You need edit access to restore files or earlier versions.</p>
      )}

      {canRestore && lookup && state === "idle" && versions.length > 0 && !currentIsDeleted && (
        <p className="rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-3 text-sm text-text-secondary">
          This file is in the folder, not deleted. Choose Restore on a version to bring back earlier content.
        </p>
      )}

      {canRestore && state === "idle" && currentIsDeleted && (
        <div className="rounded-[var(--radius-input)] border border-amber-500/40 bg-amber-500/5 px-3 py-2">
          <p className="text-sm font-medium text-amber-700">This file has been deleted.</p>
          <p className="mt-1 text-xs text-amber-700/80">
            Undelete to restore the previous version as the current file.
          </p>
          <button
            type="button"
            onClick={() => { void handleUndelete(); }}
            disabled={busy !== null}
            className="mt-2 inline-flex items-center gap-1.5 rounded-[var(--radius-button)] bg-amber-500 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-amber-600 disabled:opacity-60"
          >
            {busy === "undelete" ? "Undeleting…" : "Undelete"}
          </button>
        </div>
      )}

      {state === "idle" && versions.length > 0 && (
        <div className="max-h-80 overflow-y-auto rounded-[var(--radius-input)] border border-border-subtle">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-bg-secondary">
              <tr className="border-b border-border-subtle text-left text-xs uppercase tracking-wider text-text-muted">
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Size</th>
                <th className="px-3 py-2 font-medium">State</th>
                <th className="px-3 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {versions.map((v) => (
                <tr key={v.versionId} className="border-b border-border-subtle/40 last:border-b-0">
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-text-muted">
                    {formatDateTime(v.lastModified)}
                  </td>
                  <td className="px-3 py-2 text-text-secondary">
                    {v.isDeleteMarker ? "—" : formatSize(v.size)}
                  </td>
                  <td className="px-3 py-2">
                    {v.isCurrent && v.isDeleteMarker ? (
                      <Badge tone="danger">deleted (current)</Badge>
                    ) : v.isCurrent ? (
                      <Badge tone="success">current</Badge>
                    ) : v.isDeleteMarker ? (
                      <Badge>delete marker</Badge>
                    ) : (
                      <Badge>version</Badge>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {canRestore && !v.isCurrent && !v.isDeleteMarker && (
                      <button
                        type="button"
                        onClick={() => { void handleRestore(v.versionId); }}
                        disabled={busy !== null}
                        className="rounded-[var(--radius-button)] border border-border bg-bg-primary px-2.5 py-1 text-xs font-medium text-text-primary hover:bg-bg-hover disabled:opacity-60"
                      >
                        {busy === v.versionId ? "Restoring…" : "Restore"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
