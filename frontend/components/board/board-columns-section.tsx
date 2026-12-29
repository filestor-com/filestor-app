"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Pencil, Trash2 } from "lucide-react";
import { BOARD_STATE_LABELS, type Board, type BoardStateCode } from "@filestor/shared/boards";
import { COLUMN_CATEGORIES } from "@/lib/board/column-draft";
import { boardErrorMessage } from "@/lib/board/errors";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { CommandOutcome } from "./command-outcome";
import type { BoardColumnsSettings, ColumnRow } from "./use-board-columns-settings";

const issues = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "issue" : "issues"}`;

/**
 * Board settings' Columns section (docs/design/board-custom-states.md §
 * Board settings), for managers: one row per state with its name, category
 * and issue count; Move up and Move down, Rename, Remove (asking where a
 * column's issues go when it holds any) and Add column. Edits stay a draft
 * until Save; Cancel discards them. An archived board's columns are
 * read-only.
 */
export function BoardColumnsSection({ board, columns }: {
  board: Board;
  /** Owned by the dialog, so a pending save keeps it open. */
  columns: BoardColumnsSettings;
}) {
  const editable = board.archivedAt === null;
  const busy = columns.save.busy;
  return (
    <section aria-labelledby="board-columns" className="flex flex-col gap-2">
      <h3 id="board-columns" className="text-control font-medium text-text-primary">Columns</h3>
      <p className="text-control text-text-muted">
        {editable
          ? "Each column is a status in one of five categories. Every category keeps at least one column. Changes apply when you save."
          : "Restore the board to change its columns."}
      </p>
      {columns.status === "loading" && <p role="status" className="text-control text-text-muted">Loading columns…</p>}
      {columns.status === "error" && <ErrorBanner>Columns couldn&apos;t be loaded. <Button size="sm" onClick={columns.retry}>Retry</Button></ErrorBanner>}
      {columns.rows.length > 0 && (
        <ol aria-label="Columns" className="flex flex-col divide-y divide-border-subtle rounded-[var(--radius-panel)] border border-border-subtle">
          {columns.rows.map((row) => <ColumnItem key={row.key} row={row} columns={columns} editable={editable} busy={busy} />)}
        </ol>
      )}
      {columns.removals.length > 0 && (
        <ul aria-label="Columns to remove" className="flex flex-col gap-1 text-meta text-text-secondary">
          {columns.removals.map((removal) => (
            <li key={removal.id}>
              {`${removal.name} will be removed`}
              {removal.issueCount > 0 ? `; its ${issues(removal.issueCount)} move to ${columns.rows.find((r) => r.id === removal.moveTo)?.name ?? "another column"}.` : "."}
            </li>
          ))}
        </ul>
      )}
      {editable && columns.status === "ready" && <AddColumn columns={columns} disabled={busy} />}
      <CommandOutcome status={columns.save.status} subject="change" onCheckAgain={columns.save.checkAgain} />
      {columns.save.status === "failed" && (
        <ErrorBanner onDismiss={columns.save.dismissError}>{boardErrorMessage(columns.save.error, "The columns couldn't be saved.")}</ErrorBanner>
      )}
      {editable && columns.dirty && (
        <div className="flex gap-2">
          <Button variant="primary" disabled={busy} onClick={columns.submit}>{columns.save.status === "saving" ? "Saving…" : "Save columns"}</Button>
          <Button disabled={busy} onClick={columns.cancel}>Cancel</Button>
        </div>
      )}
    </section>
  );
}

function ColumnItem({ row, columns, editable, busy }: { row: ColumnRow; columns: BoardColumnsSettings; editable: boolean; busy: boolean }) {
  const [renaming, setRenaming] = useState<{ name: string; problem: string | null } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const reasonId = `column-${row.key}-remove-reason`;

  const applyRename = () => {
    if (!renaming) return;
    const problem = columns.rename(row.key, renaming.name);
    setRenaming(problem ? { ...renaming, problem } : null);
  };
  const startRemove = () => {
    if (row.needsDestination) setRemoving("");
    else columns.remove(row.key);
  };

  return (
    <li className="flex flex-col gap-2 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        {renaming ? (
          <Input aria-label={`New name for ${row.name}`} value={renaming.name} autoFocus containerClassName="min-w-0 flex-1" fieldSize="sm"
            error={renaming.problem ?? undefined}
            onChange={(event) => setRenaming({ name: event.target.value, problem: null })}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); applyRename(); } }} />
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium text-text-primary">{row.name}</span>
            <span className="text-meta text-text-muted">
              {`${BOARD_STATE_LABELS[row.category]} · ${row.id === null ? "New" : issues(row.issueCountAfter)}`}
            </span>
          </div>
        )}
        {renaming ? (
          <>
            <Button size="sm" onClick={applyRename}>Apply</Button>
            <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
          </>
        ) : editable && (
          <div className="flex items-center gap-1">
            <IconButton aria-label={`Move ${row.name} up`} icon={<ChevronUp size={16} />} size="sm" disabled={busy || row.first} onClick={() => columns.moveUp(row.key)} />
            <IconButton aria-label={`Move ${row.name} down`} icon={<ChevronDown size={16} />} size="sm" disabled={busy || row.last} onClick={() => columns.moveDown(row.key)} />
            <IconButton aria-label={`Rename ${row.name}`} icon={<Pencil size={16} />} size="sm" disabled={busy} onClick={() => setRenaming({ name: row.name, problem: null })} />
            <IconButton aria-label={`Remove ${row.name}`} icon={<Trash2 size={16} />} size="sm" disabled={busy || row.removeProblem !== null || removing !== null}
              aria-describedby={row.removeProblem ? reasonId : undefined} onClick={startRemove} />
            {row.removeProblem && <span id={reasonId} className="sr-only">{row.removeProblem}</span>}
          </div>
        )}
      </div>
      {removing !== null && editable && (
        <div className="flex flex-wrap items-end gap-2">
          <Select label={`Move its ${issues(row.issueCountAfter)} to`} value={removing} fieldSize="sm" onChange={(event) => setRemoving(event.target.value)}>
            <option value="" disabled>Choose a column</option>
            {row.destinations.map((column) => <option key={column.key} value={column.id!}>{column.name}</option>)}
          </Select>
          <Button size="sm" variant="danger" disabled={!removing} onClick={() => { columns.remove(row.key, removing); setRemoving(null); }}>
            Remove column
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRemoving(null)}>Keep it</Button>
        </div>
      )}
    </li>
  );
}

function AddColumn({ columns, disabled }: { columns: BoardColumnsSettings; disabled: boolean }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<BoardStateCode>("todo");
  const [problem, setProblem] = useState<string | null>(null);
  const add = () => {
    const refused = columns.add(name, category);
    setProblem(refused);
    if (!refused) setName("");
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Input label="New column" value={name} fieldSize="sm" containerClassName="min-w-0 flex-1" autoComplete="off"
        error={problem ?? undefined} disabled={disabled || columns.addProblem !== null}
        onChange={(event) => { setName(event.target.value); setProblem(null); }}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(); } }} />
      <Select label="Category" value={category} fieldSize="sm" disabled={disabled || columns.addProblem !== null}
        onChange={(event) => setCategory(event.target.value as BoardStateCode)}>
        {COLUMN_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
      </Select>
      <Button size="sm" disabled={disabled || columns.addProblem !== null} onClick={add}>Add column</Button>
      {columns.addProblem && <p className="w-full text-meta text-text-muted">{columns.addProblem}</p>}
    </div>
  );
}
