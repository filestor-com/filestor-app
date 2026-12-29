"use client";

import { PageHeader } from "@/components/shell/page-header";
import { ReleaseImport } from "./release-import";
import { useAdminPage } from "./use-admin-page";

export default function AdminPage() {
  const { isPending, releases, loading, error, busy, retentionDays, retentionInput, setRetentionInput, form, setForm, handleSaveRetention, handlePublish, handleDelete, refresh } = useAdminPage();

  if (isPending || (loading && !error)) {
    return (
      <div className="flex min-h-48 items-center justify-center">
        <div className="text-text-secondary">Loading admin…</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Admin" meta="Platform operations." />

      {error && (
        <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-text-primary">Agent releases</h2>
          <span className="rounded-full bg-bg-hover px-3 py-1 text-xs text-text-secondary">
            {releases.length} published
          </span>
        </div>
        <p className="mt-1 text-sm text-text-secondary">
          Publish a new build to push it to agents on the matching channel/OS/arch. Agents poll
          hourly and only apply a release that is newer than their own version and whose
          signature verifies against the bundled public key. The signature from{" "}
          <code className="rounded bg-bg-hover px-1 text-xs">filestor-release-sign</code> covers the
          version, channel, OS, arch, URL, sha256 and mandatory flag, so enter each exactly as signed.
        </p>

        <div className="mt-4 grid gap-2">
          {releases.length > 0 ? (
            releases.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-panel)] border border-border-subtle bg-bg-primary px-4 py-2.5 text-sm"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-mono text-text-primary">v{r.version}</span>
                  <span className="rounded-full bg-bg-hover px-2 py-0.5 text-xs text-text-secondary">
                    {r.channel} · {r.os}/{r.arch}
                  </span>
                  {r.mandatory && (
                    <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700">mandatory</span>
                  )}
                  <span className="truncate text-xs text-text-muted">{r.url}</span>
                </div>
                <button
                  type="button"
                  onClick={() => { void handleDelete(r.id); }}
                  disabled={busy === `delete-${r.id}`}
                  className="rounded-[var(--radius-button)] border border-red-500/40 px-2.5 py-1 text-xs text-danger hover:bg-red-500/5 disabled:opacity-60"
                >
                  Yank
                </button>
              </div>
            ))
          ) : (
            <div className="rounded-[var(--radius-panel)] border border-dashed border-border bg-bg-primary px-4 py-5 text-sm text-text-secondary">
              No releases published.
            </div>
          )}
        </div>

        <ReleaseImport releases={releases} onPublished={refresh} />

        <h3 className="mt-4 text-sm font-semibold text-text-primary">Publish one release</h3>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <input
            type="text"
            value={form.version}
            onChange={(e) => setForm((f) => ({ ...f, version: e.target.value }))}
            placeholder="version (1.2.3)"
            className="rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1.5 text-sm"
          />
          <select
            value={form.channel}
            onChange={(e) => setForm((f) => ({ ...f, channel: e.target.value }))}
            className="rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1.5 text-sm"
          >
            <option value="stable">stable</option>
            <option value="beta">beta</option>
          </select>
          <select
            value={form.os}
            onChange={(e) => setForm((f) => ({ ...f, os: e.target.value }))}
            className="rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1.5 text-sm"
          >
            <option value="linux">linux</option>
            <option value="darwin">darwin</option>
            <option value="windows">windows</option>
          </select>
          <select
            value={form.arch}
            onChange={(e) => setForm((f) => ({ ...f, arch: e.target.value }))}
            className="rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1.5 text-sm"
          >
            <option value="amd64">amd64</option>
            <option value="arm64">arm64</option>
          </select>
          <input
            type="text"
            value={form.url}
            onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
            placeholder="https://… (binary URL)"
            className="col-span-2 rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1.5 text-sm sm:col-span-4"
          />
          <input
            type="text"
            value={form.sha256}
            onChange={(e) => setForm((f) => ({ ...f, sha256: e.target.value }))}
            placeholder="sha256 (64 hex)"
            className="col-span-2 rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1.5 font-mono text-xs"
          />
          <input
            type="text"
            value={form.ed25519Signature}
            onChange={(e) => setForm((f) => ({ ...f, ed25519Signature: e.target.value }))}
            placeholder="release envelope signature (base64)"
            className="col-span-2 rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1.5 font-mono text-xs"
          />
          <textarea
            value={form.releaseNotes}
            onChange={(e) => setForm((f) => ({ ...f, releaseNotes: e.target.value }))}
            placeholder="release notes (optional)"
            rows={2}
            className="col-span-2 rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1.5 text-sm sm:col-span-4"
          />
          <label className="col-span-2 flex items-start gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={form.mandatory}
              onChange={(e) => setForm((f) => ({ ...f, mandatory: e.target.checked }))}
              className="mt-0.5"
            />
            <span>
              mandatory — overrides the per-agent <code className="rounded bg-bg-hover px-1 text-xs">auto-update</code> toggle.
              Every agent on this channel + os/arch will apply this release on its next poll
              (within ~1h). Use sparingly; bad mandatory release can brick the fleet.
            </span>
          </label>
          <button
            type="button"
            onClick={() => { void handlePublish(); }}
            disabled={busy === "publish"}
            className="col-span-2 rounded-[var(--radius-button)] border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
          >
            {busy === "publish" ? "Publishing..." : "Publish release"}
          </button>
        </div>
      </section>

      <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-text-primary">Audit log retention</h2>
          {retentionDays !== null && (
            <span className="rounded-full bg-bg-hover px-3 py-1 text-xs text-text-secondary">
              current: {retentionDays} days
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-text-secondary">
          How long audit events are kept before automatic deletion. Applies platform-wide; not
          per-org. Low-probability sampled cleanup runs on writes (no separate cron). Valid
          range: 7–3650 days.
        </p>
        <div className="mt-4 flex items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            Retention days
            <input
              type="number"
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
            disabled={busy === "retention"}
            className="rounded-[var(--radius-button)] border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
          >
            {busy === "retention" ? "Saving…" : "Save"}
          </button>
        </div>
      </section>
    </div>
  );
}
