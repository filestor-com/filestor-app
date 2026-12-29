"use client";

import type { AgentRelease } from "@/lib/api";
import { useReleaseImport, type ImportRow } from "./use-release-import";

function rowStatus(row: ImportRow): { label: string; className: string } {
  if (row.published) return { label: "Already published", className: "text-text-secondary" };
  if (row.verified === null) return { label: "Checking…", className: "text-text-secondary" };
  if (!row.verified) return { label: "Signature invalid", className: "text-danger" };
  return { label: "Signed", className: "text-green-600" };
}

/** Import release (FIX-86): publish the manifest the Agent release workflow printed. */
export function ReleaseImport({ releases, onPublished }: { releases: readonly AgentRelease[]; onPublished: () => Promise<void> }) {
  const { text, setText, rows, problem, error, notice, importing, canPublish, pendingCount, handleImport } = useReleaseImport(releases, onPublished);

  return (
    <div className="mt-4 rounded-[var(--radius-panel)] border border-border bg-bg-primary p-4">
      <h3 className="text-sm font-semibold text-text-primary">Import release</h3>
      <p className="mt-1 text-xs text-text-secondary">
        Paste the signed JSON manifest from the agent release build. Every release must be signed with this site&apos;s release key.
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="release manifest (JSON)"
        aria-label="Release manifest"
        rows={4}
        disabled={importing}
        spellCheck={false}
        className="mt-3 w-full rounded-[var(--radius-input)] border border-border bg-bg-secondary px-2 py-1.5 font-mono text-xs"
      />
      {rows.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1 text-sm" aria-label="Manifest releases">
          {rows.map((row) => {
            const status = rowStatus(row);
            return (
              <li key={row.target} className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-text-primary">
                  {row.release.version} · {row.release.channel} · {row.release.os}/{row.release.arch}
                  {row.release.mandatory ? " · mandatory" : ""}
                </span>
                <span className={`text-xs ${status.className}`}>{status.label}</span>
              </li>
            );
          })}
        </ul>
      )}
      {(problem || error) && <p className="mt-3 text-sm text-danger">{problem || error}</p>}
      {notice && <p className="mt-3 text-sm text-green-600">{notice}</p>}
      {rows.length > 0 && (
        <button
          type="button"
          onClick={() => { void handleImport(); }}
          disabled={!canPublish}
          className="mt-3 rounded-[var(--radius-button)] border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
        >
          {importing ? "Publishing…" : pendingCount === 0 ? "All published" : `Publish ${pendingCount} release${pendingCount === 1 ? "" : "s"}`}
        </button>
      )}
    </div>
  );
}
