"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Settings } from "lucide-react";
import type { Board } from "@filestor/shared/boards";
import { boardErrorMessage } from "@/lib/board/errors";
import type { BoardListFilters } from "@/lib/board/filters";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { BOARD_DIRECTORY_PATH } from "@/lib/board/location";
import { BoardColumnsSection } from "./board-columns-section";
import { BoardDefaultViewSection } from "./board-default-view-section";
import { BoardGitHubSection } from "./board-github-section";
import { CommandOutcome } from "./command-outcome";
import { useBoardLifecycle } from "./use-board-settings";
import { useBoardColumnsSettings } from "./use-board-columns-settings";
import { useBoardDefaultViewSettings } from "./use-board-default-view-settings";
import type { IdempotentCommand } from "./use-idempotent-command";

/** Board settings (managers): the board's columns and default view
 *  (docs/design/board-custom-states.md); the repositories linking pull requests
 *  (docs/design/board-github-imports-removed.md); archive an active board;
 *  restore or delete an archived one (Native Board mockups P08–P10,
 *  docs/design/board-deletion.md). */
export function BoardSettingsControl({ board }: { board: Board }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}><Settings size={16} aria-hidden="true" /> Board settings</Button>
      {open && <BoardSettingsDialog board={board} onClose={() => setOpen(false)} />}
    </>
  );
}

export function BoardSettingsDialog({ board, currentView = null, onClose }: {
  board: Board;
  /** What the board page shows, for Default view's Use current view; null elsewhere. */
  currentView?: BoardListFilters | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const lifecycle = useBoardLifecycle(board.id, () => router.push(BOARD_DIRECTORY_PATH));
  const [confirmKey, setConfirmKey] = useState("");
  // The Columns and Default view saves are owned here so that, like the
  // lifecycle commands, a pending or unconfirmed save keeps the dialog open
  // and its key alive (Codex review on #847).
  const columns = useBoardColumnsSettings(board.id);
  const defaultView = useBoardDefaultViewSettings(board.id, board.capabilities.write);
  const commands = [lifecycle.archive, lifecycle.restore, lifecycle.remove, columns.save, defaultView.save];
  const busy = commands.some((command) => command.busy);
  const revision = { expectedSettingsRev: board.settingsRev };
  // Every command's outcome renders here, whatever the board's state now: a
  // refresh that flips it while an answer is unknown must not hide that
  // command's Check again (Codex review on #696).
  const outcomes: Array<[IdempotentCommand<unknown>, string]> = [
    [lifecycle.archive as IdempotentCommand<unknown>, "The board couldn't be archived."],
    [lifecycle.restore as IdempotentCommand<unknown>, "The board couldn't be restored."],
    [lifecycle.remove as IdempotentCommand<unknown>, "The board couldn't be deleted."],
  ];

  return (
    <Dialog open onClose={onClose} closeDisabled={busy} title="Board settings" restoreFocus containKeys>
      <div className="flex flex-col gap-5">
        <p className="text-control text-text-muted">{board.name} · {board.key}</p>
        {outcomes.map(([command, fallback], index) => (
          <div key={index} className="flex flex-col gap-2 empty:hidden">
            <CommandOutcome status={command.status} subject="change" onCheckAgain={command.checkAgain} />
            {command.status === "failed" && <ErrorBanner onDismiss={command.dismissError}>{boardErrorMessage(command.error, fallback)}</ErrorBanner>}
          </div>
        ))}
        <BoardColumnsSection board={board} columns={columns} />
        <BoardDefaultViewSection board={board} settings={defaultView} currentView={currentView} />
        <BoardGitHubSection board={board} />
        {board.archivedAt === null ? (
          <section aria-labelledby="board-archive" className="flex flex-col gap-2">
            <h3 id="board-archive" className="text-control font-medium text-text-primary">Archive board</h3>
            <p className="text-control text-text-muted">Issues stay readable. New changes will be paused.</p>
            <div><Button disabled={busy} onClick={() => lifecycle.archive.submit(revision)}>Archive board</Button></div>
          </section>
        ) : (
          <>
            <section aria-labelledby="board-restore" className="flex flex-col gap-2">
              <h3 id="board-restore" className="text-control font-medium text-text-primary">This board is archived</h3>
              <p className="text-control text-text-muted">Read existing work; authorized comment removal is still available.</p>
              <div><Button disabled={busy} onClick={() => lifecycle.restore.submit(revision)}>Restore board</Button></div>
            </section>
            <section aria-labelledby="board-delete" className="flex flex-col gap-2">
              <h3 id="board-delete" className="text-control font-medium text-text-primary">Delete board</h3>
              <p className="text-control text-text-muted">Deleting removes its issues, comments, images and imports for good. It can&apos;t be undone.</p>
              <Input label={`Type ${board.key} to confirm`} value={confirmKey} className="w-full" autoComplete="off"
                onChange={(event) => { lifecycle.remove.dismissError(); setConfirmKey(event.target.value.toUpperCase()); }} />
              <div>
                <Button variant="danger" disabled={busy || confirmKey !== board.key} onClick={() => lifecycle.remove.submit(revision)}>
                  {lifecycle.remove.status === "saving" ? "Deleting…" : "Delete board"}
                </Button>
              </div>
            </section>
          </>
        )}
        <div className="flex justify-end"><Button onClick={onClose} disabled={busy}>Close</Button></div>
      </div>
    </Dialog>
  );
}
