"use client";

import { PageHeader } from "@/components/shell/page-header";
import { FileSearch } from "lucide-react";
import { formatDateTime } from "@/lib/format";
import { AUDIT_ACTION_LABELS as ACTION_LABELS, auditActionLabel as actionLabel } from "@/lib/audit-actions";

import { useAuditPage } from "./use-audit-page";

/** Compact metadata renderer. Audit metadata is per-action, so we
 *  stringify cautiously — keys we recognize get rendered as `key: value`,
 *  everything else falls back to JSON. */
function metadataPreview(meta: Record<string, unknown> | null): string {
  if (!meta) return "";
  const entries = Object.entries(meta);
  if (entries.length === 0) return "";
  return entries
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
    .join(" • ");
}

export default function AuditPage() {
  const { session, isPending, rows, total, loading, error, actionFilter, setActionFilter, canRead, previousPage, nextPage, canGoBack, canGoNext } = useAuditPage();

  if (isPending || !session?.user) {
    return (
      <div className="flex min-h-48 items-center justify-center">
        <div className="text-text-secondary">Loading…</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Audit log"
        icon={<FileSearch size={20} />}
        meta="Append-only record of administrative + file-mutation events in this workspace."
      />

      {!canRead ? (
        <section className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary px-6 py-8 text-center shadow-[0_1px_2px_0_var(--color-shadow)]">
          <p className="text-sm text-text-secondary">
            The audit log is visible to owners and admins of your workspace.
          </p>
        </section>
      ) : (
        <section className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-6 py-4">
            <h2 className="text-base font-semibold">Events</h2>
            <div className="flex items-center gap-2 text-xs text-text-muted">
              <label htmlFor="action-filter">Filter:</label>
              <select
                id="action-filter"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
                className="rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1 text-xs text-text-primary"
              >
                <option value="">All actions</option>
                {Object.entries(ACTION_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <span>· {total} total</span>
            </div>
          </div>

          {error && (
            <p className="m-4 rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}

          {loading ? (
            <p className="p-6 text-sm text-text-secondary">Loading events…</p>
          ) : rows.length === 0 ? (
            <p className="p-6 text-sm text-text-muted">No events yet. Try a workspace action.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border-subtle text-left text-xs uppercase tracking-wider text-text-muted">
                    <th className="px-6 py-2 font-medium">When</th>
                    <th className="px-3 py-2 font-medium">Action</th>
                    <th className="px-3 py-2 font-medium">Actor</th>
                    <th className="px-3 py-2 font-medium">Target</th>
                    <th className="px-6 py-2 font-medium">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-b border-border-subtle/40 last:border-b-0">
                      <td className="whitespace-nowrap px-6 py-2 text-xs text-text-muted">
                        {formatDateTime(row.createdAt)}
                      </td>
                      <td className="px-3 py-2 text-text-primary">{actionLabel(row.action)}</td>
                      <td className="px-3 py-2 text-text-secondary">
                        {row.actorUserId
                          ? `${row.actorUserId.slice(0, 8)}… (${row.actorRole ?? "?"})`
                          : "system"}
                      </td>
                      <td className="px-3 py-2 text-text-secondary">
                        {row.targetType ? (
                          <span title={row.targetId ?? ""}>
                            {row.targetType}
                            {row.targetId ? `: ${row.targetId.length > 32 ? row.targetId.slice(0, 32) + "…" : row.targetId}` : ""}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-6 py-2 text-xs text-text-muted">{metadataPreview(row.metadata)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {rows.length > 0 && (
            <div className="flex items-center justify-between border-t border-border-subtle px-6 py-3 text-xs text-text-muted">
              <button
                type="button"
                disabled={!canGoBack}
                onClick={previousPage}
                className="rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1 text-xs font-medium text-text-secondary transition-colors hover:bg-bg-hover disabled:opacity-50"
              >
                Previous
              </button>
              <span>
                Showing {rows.length} of {total}
              </span>
              <button
                type="button"
                disabled={!canGoNext}
                onClick={nextPage}
                className="rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1 text-xs font-medium text-text-secondary transition-colors hover:bg-bg-hover disabled:opacity-50"
              >
                Next
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
