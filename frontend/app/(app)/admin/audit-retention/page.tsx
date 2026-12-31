"use client";

import { useAuditRetention } from "./use-audit-retention";

export default function AuditRetentionPage() {
  const { retentionDays, retentionInput, setRetentionInput, error, saving, handleSaveRetention } = useAuditRetention();

  return (
    <div className="flex flex-col gap-6">
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {retentionDays === null && !error && <p role="status">Loading audit retention…</p>}
      <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-text-primary">Audit retention</h2>
          {retentionDays !== null && (
            <span className="rounded-full bg-bg-hover px-3 py-1 text-xs text-text-secondary">
              current: {retentionDays} days
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-text-secondary">
          Choose how long Filestor keeps audit events across all workspaces.
          Shortening this period makes older events eligible for deletion.
          Enter 7 to 3,650 days.
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            Retention days
            <input
              type="number"
              disabled={saving || retentionDays === null}
              min={7}
              max={3650}
              value={retentionInput}
              onChange={(e) => setRetentionInput(e.target.value)}
              className="w-32 rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1.5 text-sm text-text-primary"
            />
          </label>
          <button
            type="button"
            onClick={() => { void handleSaveRetention(); }}
            disabled={saving || retentionDays === null}
            className="rounded-[var(--radius-button)] border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </section>
    </div>
  );
}
