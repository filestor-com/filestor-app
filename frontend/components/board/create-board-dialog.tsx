"use client";

import { useId, useState, type FormEvent } from "react";
import { BOARD_KEY_PATTERN, BOARD_NAME_MAX, type Board, type BoardReadMode } from "@filestor/shared/boards";
import { boardErrorMessage } from "@/lib/board/errors";
import { normalizeBoardKey, suggestBoardKey } from "@/lib/board/key";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { useBoardGroupOptions, useBoardRootOptions, useCreateBoard } from "./use-board-directory";
import { CommandOutcome } from "./command-outcome";

/** Create board (managers): name, immutable key, who can read it and the
 *  R2 root that stores its data (S1k-6d; a root is required since S1l-2). */
export function CreateBoardDialog({ onClose, onCreated, initial, initialRootId }: {
  onClose: () => void;
  onCreated: (board: Board) => void;
  initialRootId?: string;
  /** A starting name and audience (Copy into Board seeds a restricted
   *  note's covering groups); every field stays editable. */
  initial?: { name?: string; readMode: BoardReadMode; groupIds: readonly string[] };
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [readMode, setReadMode] = useState<BoardReadMode>(initial?.readMode ?? "open");
  const [groupIds, setGroupIds] = useState<string[]>(() => [...(initial?.groupIds ?? [])]);
  const command = useCreateBoard(onCreated);
  const groups = useBoardGroupOptions(readMode === "restricted");
  const rootOptions = useBoardRootOptions();
  const { roots } = rootOptions;
  /** The root chosen; with a single root, that one until another is chosen. */
  const [chosenRootId, setRootId] = useState<string | null>(initialRootId ?? null);
  const rootId = chosenRootId ?? (roots.length === 1 ? roots[0]!.id : null);
  /** The chosen root was removed meanwhile (the root list refreshed): the
   *  choice stays on screen and a new one is required (Codex review on #695). */
  const staleRoot = chosenRootId !== null && !roots.some((root) => root.id === chosenRootId);
  const accessId = useId();
  const storageId = useId();
  const effectiveKey = keyEdited ? key : suggestBoardKey(name);
  const keyValid = BOARD_KEY_PATTERN.test(effectiveKey);
  const canSubmit = !command.busy && name.trim() !== "" && keyValid && rootId !== null && !staleRoot;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || rootId === null) return;
    command.submit({ key: effectiveKey, name: name.trim(), readMode, groupIds: readMode === "restricted" ? groupIds : [], rootId });
  };
  const edit = (apply: () => void) => {
    command.dismissError();
    apply();
  };

  return (
    <Dialog open onClose={onClose} closeDisabled={command.status === "saving" || command.status === "checking"} title="Create board" restoreFocus containKeys>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <fieldset disabled={command.busy} className="flex flex-col gap-4">
          <Input label="Name" value={name} maxLength={BOARD_NAME_MAX} autoFocus className="w-full"
            onChange={(event) => edit(() => setName(event.target.value))} />
          <Input label="Key" value={effectiveKey} className="w-full"
            hint="Starts issue keys such as OPS-42. 2–10 letters or digits, starting with a letter. It can't be changed later."
            error={effectiveKey !== "" && !keyValid ? "Use 2–10 uppercase letters or digits, starting with a letter." : undefined}
            onChange={(event) => edit(() => { setKeyEdited(true); setKey(normalizeBoardKey(event.target.value)); })} />
          <div role="radiogroup" aria-labelledby={accessId} className="flex flex-col gap-2">
            <span id={accessId} className="text-control font-medium text-text-primary">Who can read it</span>
            <label className="flex items-start gap-2 text-control">
              <input type="radio" name="readMode" checked={readMode === "open"} onChange={() => edit(() => setReadMode("open"))} className="mt-1" />
              <span>Everyone in the workspace</span>
            </label>
            <label className="flex items-start gap-2 text-control">
              <input type="radio" name="readMode" checked={readMode === "restricted"} onChange={() => edit(() => setReadMode("restricted"))} className="mt-1" />
              <span>Editors, managers and the groups you choose</span>
            </label>
          </div>
          {readMode === "restricted" && (
            <fieldset className="flex flex-col gap-1 rounded-[var(--radius-button)] border border-border-subtle p-3">
              <legend className="px-1 text-meta text-text-muted">Groups that can read this board</legend>
              {groups.status === "loading" && <p className="text-meta text-text-muted">Loading groups…</p>}
              {groups.status === "error" && (
                <p className="text-meta text-text-muted">Couldn&apos;t load groups. <Button size="sm" variant="ghost" onClick={groups.retry}>Retry</Button></p>
              )}
              {groups.status === "ready" && groups.groups.length === 0 && <p className="text-meta text-text-muted">No groups yet. Only editors and managers will read it.</p>}
              {groups.groups.map((group) => (
                <label key={group.id} className="flex items-center gap-2 text-control max-md:min-h-11">
                  <input type="checkbox" checked={groupIds.includes(group.id)}
                    onChange={(event) => edit(() => setGroupIds((ids) => event.target.checked ? [...ids, group.id] : ids.filter((id) => id !== group.id)))} />
                  {group.name}
                </label>
              ))}
            </fieldset>
          )}
          <div role="radiogroup" aria-labelledby={storageId} className="flex flex-col gap-2">
            <span id={storageId} className="text-control font-medium text-text-primary">Where its data is stored</span>
            {rootOptions.status === "loading" && <p className="text-meta text-text-muted">Loading roots…</p>}
            {rootOptions.status === "error" && (
              <p className="text-meta text-text-muted">Couldn&apos;t load roots. <Button size="sm" variant="ghost" onClick={rootOptions.retry}>Retry</Button></p>
            )}
            {rootOptions.status === "ready" && roots.length === 0 && !staleRoot && (
              <p className="text-meta text-text-primary">A board&apos;s issues, comments and images are kept in an R2 root. Add one under Storage, then create the board.</p>
            )}
            {roots.map((root) => (
              <label key={root.id} className="flex items-start gap-2 text-control">
                <input type="radio" name="storage" checked={rootId === root.id} onChange={() => edit(() => setRootId(root.id))} className="mt-1" />
                <span>{root.name} <span className="text-text-muted">(R2)</span></span>
              </label>
            ))}
            {staleRoot && (
              <p role="alert" className="text-meta text-text-primary">The root you chose was removed. Choose where to store the board.</p>
            )}
            {rootId !== null && !staleRoot && (
              <p className="text-meta text-text-muted">Issues, comments and images are kept in your bucket, under .filestor/boards/. The root can&apos;t be removed while the board uses it.</p>
            )}
          </div>
        </fieldset>
        <CommandOutcome status={command.status} subject="board" onCheckAgain={command.checkAgain} />
        {command.status === "failed" && (
          <ErrorBanner onDismiss={command.dismissError}>{boardErrorMessage(command.error, "The board couldn't be created.")}</ErrorBanner>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose} disabled={command.status === "saving" || command.status === "checking"}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!canSubmit}>
            {command.status === "saving" ? "Creating…" : "Create board"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
