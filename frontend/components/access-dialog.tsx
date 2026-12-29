"use client";

import { useAccessRules, type GroupAccessRow } from "./use-access-rules";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

interface AccessDialogProps {
  open: boolean;
  path: string | null;
  label?: string | null;
  onClose: () => void;
  onSaved?: () => void;
}

export function AccessDialog({ open, path, label, onClose, onSaved }: AccessDialogProps) {
  const { root, relativePath, rows, readMode, setReadMode, loading, saving, error, selectedGroups, updateRow, save } = useAccessRules(open, path, onClose, onSaved);
  const title = label ? `Access for ${label}` : "Access";

  return (
    <Dialog open={open} onClose={onClose} title={title}>
      {!path ? (
        <p className="text-sm text-text-secondary">Select an item to manage access.</p>
      ) : !root || relativePath === null ? (
        <p className="text-sm text-text-secondary">This item does not belong to a connected storage root.</p>
      ) : (
        <div className="grid gap-4">
          <div className="rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary px-3 py-2 text-xs leading-5 text-text-secondary">
            <div>
              <span className="font-medium text-text-primary">Storage:</span> {root.name}
            </div>
            <div>
              <span className="font-medium text-text-primary">Path:</span>{" "}
              <span className="font-mono">{relativePath ? `/${relativePath}` : "(whole root)"}</span>
            </div>
          </div>

          <label className="flex items-start gap-3 rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={readMode === "restricted"}
              onChange={(event) => setReadMode(event.target.checked ? "restricted" : "open")}
              className="mt-1"
            />
            <span>
              <span className="block font-medium text-text-primary">Restrict this storage root to group access</span>
              <span className="mt-1 block text-xs leading-5 text-text-muted">
                When restricted, viewers only see folders or files granted to their groups. Owners,
                admins, and editors keep their workspace-level access. Grants give read access
                only — editing always follows the organization role.
              </span>
            </span>
          </label>

          {loading ? (
            <p className="text-sm text-text-secondary">Loading groups...</p>
          ) : rows.length === 0 ? (
            <p className="rounded-[var(--radius-input)] border border-dashed border-border bg-bg-primary px-3 py-3 text-sm text-text-secondary">
              No groups exist yet. Create groups in Organization, then return here to grant access.
            </p>
          ) : (
            <div className="max-h-72 overflow-y-auto rounded-[var(--radius-input)] border border-border-subtle">
              {rows.map((row) => (
                <div
                  key={row.group.id}
                  className="grid gap-2 border-b border-border-subtle bg-bg-primary px-3 py-3 last:border-b-0"
                >
                  <label className="flex items-start gap-3 text-sm">
                    <input
                      type="checkbox"
                      checked={row.enabled}
                      disabled={saving}
                      onChange={(event) => updateRow(row.group.id, { enabled: event.target.checked })}
                      className="mt-1"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-text-primary">{row.group.name}</span>
                      <span className="text-xs text-text-muted">
                        {row.group.memberCount} member{row.group.memberCount === 1 ? "" : "s"}
                        {accessSummary(row, relativePath)}
                      </span>
                    </span>
                  </label>
                </div>
              ))}
            </div>
          )}

          {readMode === "restricted" && selectedGroups.length === 0 && rows.every((row) => !row.inheritedAcl) && (
            <p className="text-xs leading-5 text-amber-700">
              No groups are selected for this path. Viewers will not see it after the root is restricted.
            </p>
          )}

          {error && (
            <p className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button size="sm" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={() => { void save(); }} disabled={saving || loading}>
              {saving ? "Saving..." : "Save access"}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function formatAclPath(path: string): string {
  return path ? `/${path}` : "the whole root";
}

function accessSummary(row: GroupAccessRow, relativePath: string): string {
  if (!row.effectiveAcl) return "";
  if (row.effectiveAcl.path === relativePath) {
    return " - can read this path";
  }
  return ` - can read via ${formatAclPath(row.effectiveAcl.path)}`;
}
