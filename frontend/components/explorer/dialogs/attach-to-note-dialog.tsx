"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { cx, focusRing } from "@/components/ui/styles";
import { FolderTreePicker } from "@/components/organization/folder-tree-picker";
import type { AttachFileRef } from "@/lib/notes/attach";
import { useAttachToNote } from "./use-attach-to-note";

/**
 * Explorer → Notes: pick a Markdown note in the same vault as the selected
 * files, stash a one-shot sessionStorage payload, and navigate to /notes.
 */
export function AttachToNoteDialog({
  open,
  onClose,
  files,
}: {
  open: boolean;
  onClose: () => void;
  files: AttachFileRef[];
}) {
  const router = useRouter();
  const { owningRoot, query, setQuery, selected, setSelected, busy, error,
    creating, setCreating, newName, setNewName, createFolderRel, setCreateFolderRel,
    filtered, pinnedPaths, listingBusy, attachTo, createAndAttach } = useAttachToNote(open, files, () => {
      onClose();
      router.push("/notes");
    });

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      closeDisabled={busy}
      title="Attach to note"
      className="md:max-w-lg"
    >
      <div className="flex flex-col gap-3">
        {!owningRoot ? (
          <p className="text-sm text-text-muted">Couldn’t resolve a vault for the selected files.</p>
        ) : (
          <>
            <p className="text-xs text-text-muted">
              Attach {files.length === 1 ? files[0].name : `${files.length} files`} to a note in{" "}
              <span className="font-medium text-text-primary">{owningRoot.name}</span>.
            </p>
            <Input
              type="search"
              aria-label="Search notes"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notes…"
              className="w-full"
              autoFocus
            />
            <div className="max-h-72 overflow-auto rounded-[var(--radius-input)] border border-border-subtle">
              {listingBusy ? (
                <div className="p-4 text-xs text-text-muted">Loading notes…</div>
              ) : filtered.length === 0 ? (
                <div className="p-4 text-xs text-text-muted">No Markdown notes in this vault yet.</div>
              ) : (
                <ul>
                  {filtered.map((n) => (
                    <li key={n.path}>
                      <button
                        type="button"
                        aria-pressed={selected?.path === n.path}
                        onClick={() => setSelected(n)}
                        className={cx(
                          "flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm max-md:min-h-11",
                          selected?.path === n.path ? "bg-accent text-text-on-accent" : "hover:bg-bg-hover",
                          focusRing,
                        )}
                      >
                        <span className="font-medium">
                          {n.title}
                          {pinnedPaths.has(n.path) ? (
                            <span
                              className={`ml-2 text-[10px] font-normal ${
                                selected?.path === n.path ? "text-text-on-accent/80" : "text-text-muted"
                              }`}
                            >
                              Open
                            </span>
                          ) : null}
                        </span>
                        <span
                          className={`text-[11px] ${selected?.path === n.path ? "text-text-on-accent/80" : "text-text-muted"}`}
                        >
                          {n.relPath}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {creating ? (
              <div className="flex flex-col gap-2 rounded border border-border-subtle p-3">
                <Input
                  label="New note name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Untitled"
                  fieldSize="sm"
                  className="w-full"
                />
                <div className="text-xs text-text-secondary">
                  <span className="mb-1 block">Folder</span>
                  <div className="max-h-40 overflow-auto rounded-[var(--radius-input)] border border-border bg-bg-primary p-1">
                    <FolderTreePicker
                      root={owningRoot}
                      value={createFolderRel}
                      onChange={setCreateFolderRel}
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!newName.trim() || busy}
                    onClick={() => void createAndAttach()}
                  >
                    Create & attach
                  </Button>
                </div>
              </div>
            ) : (
              <Button size="sm" variant="ghost" className="self-start" onClick={() => setCreating(true)}>
                Create a new note…
              </Button>
            )}

            {error && <ErrorBanner>{error}</ErrorBanner>}

            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                onClick={() => {
                  if (!busy) onClose();
                }}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!selected || busy}
                onClick={() => selected && void attachTo(selected)}
              >
                {busy ? "Opening…" : "Attach"}
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
