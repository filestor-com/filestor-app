"use client";

import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import type { StorageRoot } from "@/lib/api";
import { useRootActions } from "@/lib/hooks";

/**
 * Confirmation modal for removing a connected storage root. Replaces
 * the old `window.confirm` so the consequences are scannable and the
 * destructive action stands out visually. The underlying bucket/agent
 * isn't touched — Filestor just forgets about it — but the Filestor-
 * side metadata (ACL grants, share links, search index) is wiped, so
 * "you can reconnect" needs the caveat that reconnection is a fresh
 * start, not a restore.
 */
export function RemoveStorageDialog({
  open,
  root,
  onClose,
  onRemoved,
}: {
  open: boolean;
  root: StorageRoot | null;
  onClose: () => void;
  onRemoved: () => void | Promise<void>;
}) {
  const rootActions = useRootActions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const close = () => {
    if (!busy) {
      setError("");
      onClose();
    }
  };

  const handleRemove = async () => {
    if (!root) return;
    setBusy(true);
    setError("");
    try {
      await rootActions.delete(root.id);
      await onRemoved();
      onClose();
    } catch (err) {
      setError((err as Error).message ?? "Failed to remove storage");
    } finally {
      setBusy(false);
    }
  };

  const providerLabel =
    root?.provider === "agent" ? "the connected agent" : "your cloud provider";

  return (
    <Dialog open={open} onClose={close} title="Remove storage">
      <div className="space-y-3">
        <p className="text-sm text-text-primary">
          Remove <span className="font-medium">{root?.name ?? "this storage"}</span> from Filestor?
        </p>
        <p className="text-sm text-text-secondary">
          The underlying bucket and files are <strong>not</strong> deleted —
          they remain in {providerLabel}. Filestor just stops knowing about them.
        </p>
        <div className="rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary px-3 py-2 text-xs text-text-secondary">
          <p className="font-medium text-text-primary">What gets disconnected:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>Members can no longer see these files in the explorer.</li>
            <li>Public share links to files in this storage return 404.</li>
            <li>Group ACL grants on this storage are removed.</li>
            <li>Search results from this storage are wiped.</li>
          </ul>
        </div>
        <p className="text-sm text-text-secondary">
          You can reconnect the same bucket later, but every disconnected
          service has to be set up again — ACL grants, share links, and the
          search index are not restored.
        </p>
        {error && (
          <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
            {error}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={close}
            disabled={busy}
            className="rounded-[var(--radius-button)] px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => { void handleRemove(); }}
            disabled={busy}
            className="rounded-[var(--radius-button)] border border-red-500/40 px-3 py-1.5 text-sm font-semibold tracking-wide text-danger hover:bg-red-500/5 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "REMOVING…" : "REMOVE"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
