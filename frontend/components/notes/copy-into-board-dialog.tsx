"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { BOARD_STATE_CODES, BOARD_TITLE_MAX, type BoardStateCode } from "@filestor/shared/boards";
import type { NoteLossKind } from "@filestor/shared/board-note-copy";
import { BOARD_STATE_LABELS } from "@/lib/board/filters";
import { boardErrorMessage } from "@/lib/board/errors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Select } from "@/components/ui/select";
import { cx, fieldClasses, labelClasses } from "@/components/ui/styles";
import { CommandOutcome } from "@/components/board/command-outcome";
import { CreateBoardDialog } from "@/components/board/create-board-dialog";
import { useNoteCopy, type NoteCopyModel, type NoteCopyRefusal } from "./use-note-copy";

const LOSS_LABELS: Record<NoteLossKind, string> = {
  unsupported_text: "Text that isn't a card or column",
  nested_content: "Nested lines, kept as description text without their structure",
  frontmatter_key: "Frontmatter with no Board equivalent",
  card_before_column: "A card before the first column",
  kanban_settings: "Kanban plugin settings",
  code_block: "A code block",
  embedded_file: "An embedded file, kept as a link to the source; readers need access to it",
};

const plural = (n: number, word: string) => `${n.toLocaleString()} ${n === 1 ? word : `${word}s`}`;

/** The refusal's heading, explanation and recovery, or null for the
 *  generic Board message. */
function refusalCopy(refusal: NoteCopyRefusal): { title: string; body: string; retry: "refresh" | "again" | null } | null {
  switch (refusal) {
    case "changed": return { title: "The note changed after the preview", body: "Nothing was copied. Refresh to review the current version.", retry: "refresh" };
    case "too_large": return { title: "This note is too large to copy", body: "Copy supports up to 1 MiB and 200 cards. The note is unchanged.", retry: null };
    case "unavailable": return { title: "The note's storage isn't available", body: "Its storage isn't connected, so the note can't be read. Nothing was copied.", retry: "again" };
    case "not_board": return { title: "This note isn't a Kanban board", body: "Only Kanban notes can be copied into a board.", retry: null };
    case "not_found": return { title: "This note or board isn't available", body: "It may have moved or your access changed. Nothing was copied.", retry: "refresh" };
    default: return null;
  }
}

function Refusal({ refusal, error, onRefresh, alwaysRetry = false }: { refusal: NoteCopyRefusal; error: unknown; onRefresh: () => void; alwaysRetry?: boolean }) {
  // A failed preview read can always be tried again (a network error or an
  // uncoded 5xx is transient); a refused copy offers what its reason allows.
  const known = refusalCopy(refusal);
  const copy = known ?? (alwaysRetry ? { title: "The note couldn't be read", body: "Nothing was copied.", retry: "again" as const } : null);
  return (
    <ErrorBanner>
      <span className="font-medium">{copy?.title ?? "Nothing was copied"}</span>{" "}
      {copy?.body ?? boardErrorMessage(error, "The copy couldn't be completed. Try again.")}
      {copy?.retry && (
        <Button size="sm" className="ml-2" onClick={onRefresh}>{copy.retry === "refresh" ? "Refresh preview" : "Try again"}</Button>
      )}
    </ErrorBanner>
  );
}

function StateSelect({ label, value, onChange, disabled }: { label: string; value: BoardStateCode; onChange: (state: BoardStateCode) => void; disabled: boolean }) {
  return (
    <Select aria-label={label} fieldSize="sm" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as BoardStateCode)}>
      {BOARD_STATE_CODES.map((code) => <option key={code} value={code}>{BOARD_STATE_LABELS[code]}</option>)}
    </Select>
  );
}

function Review({ model, noteTitle }: { model: NoteCopyModel; noteTitle: string }) {
  const preview = model.preview!;
  const [titlesOpen, setTitlesOpen] = useState(false);
  const [creatingBoard, setCreatingBoard] = useState(false);
  const destinationId = useId();
  const titlesId = useId();
  const target = model.boards.find((board) => board.id === model.targetBoardId) ?? null;
  const busy = model.copy.busy;

  return (
    <fieldset disabled={busy} className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <span className={labelClasses}>Source</span>
          <p className={cx(fieldClasses, "flex items-center truncate text-text-secondary")} title={preview.source.path}>{preview.source.path}</p>
          <p className="mt-1 text-meta text-text-muted">
            Read just now · {plural(preview.counts.cards, "card")} · {plural(preview.counts.columns, "column")}
          </p>
        </div>
        <div>
          <label htmlFor={destinationId} className={labelClasses}>Destination board</label>
          <select id={destinationId} className={cx(fieldClasses, "w-full")} value={model.targetBoardId ?? ""}
            onChange={(event) => model.setTargetBoardId(event.target.value)} disabled={model.boards.length === 0}>
            {model.targetBoardId === null && <option value="" disabled>{model.boardsLoading ? "Loading boards…" : "Choose a board"}</option>}
            {model.boards.map((board) => <option key={board.id} value={board.id}>{board.name} ({board.key})</option>)}
          </select>
          <p className="mt-1 text-meta text-text-muted">
            {model.boardsFailed ? (
              <>Boards couldn&apos;t be loaded.{" "}
                <button type="button" className="text-accent underline" onClick={model.retryBoards}>Try again</button></>
            ) : model.boards.length === 0 && !model.boardsLoading ? "There's no board you can add issues to." : "Boards you can edit."}
            {preview.canCreateBoard && (
              <> Or <button type="button" className="text-accent underline" onClick={() => setCreatingBoard(true)}>create a board</button>.</>
            )}
          </p>
          {creatingBoard && (
            // The new board starts with the note's audience: a restricted
            // note preselects the groups that cover it (still editable).
            <CreateBoardDialog
              initial={{
                name: noteTitle,
                readMode: preview.audience.sourceReadMode,
                groupIds: preview.audience.sourceReadMode === "restricted" ? preview.audience.coveringGroupIds : [],
              }}
              onClose={() => setCreatingBoard(false)}
              onCreated={(board) => { setCreatingBoard(false); model.adoptBoard(board); }}
            />
          )}
        </div>
      </div>

      {target && (
        <p role="note" className="rounded-md border border-border-subtle bg-bg-secondary px-3 py-2 text-control text-text-secondary">
          <span className="font-medium text-text-primary">Who will see the copy:</span>{" "}
          everyone who can read {target.name}
          {target.readMode === "open" ? " — all members." : ", through its groups."}{" "}
          {preview.audience.sourceReadMode === "restricted"
            ? `The note itself is restricted to ${plural(preview.audience.coveringGroupIds.length, "group")}.`
            : "The note is in a vault every member can read."}{" "}
          Editors, admins and owners read every board.
        </p>
      )}

      <div>
        <span className={labelClasses}>Map columns to states</span>
        <div className="overflow-x-auto rounded-md border border-border-subtle">
          <table className="w-full text-control">
            <caption className="sr-only">Note columns and the states their cards become</caption>
            <thead className="text-left text-meta text-text-muted">
              <tr><th className="px-3 py-2 font-medium">Note column</th><th className="px-3 py-2 font-medium">Unchecked cards</th><th className="px-3 py-2 font-medium">Checked cards</th></tr>
            </thead>
            <tbody>
              {preview.columns.map((column, index) => (
                <tr key={column.index} className="border-t border-border-subtle">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {column.title || "Untitled column"}{" "}
                    <span className="text-meta text-text-muted">{column.unchecked} · {column.checked}</span>
                  </th>
                  <td className="px-3 py-2">
                    {column.unchecked === 0 ? <span className="text-text-muted">None</span> : (
                      <StateSelect label={`${column.title}: unchecked cards`} value={model.mappings[index]!.unchecked} disabled={busy}
                        onChange={(state) => model.setMapping(index, "unchecked", state)} />
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {column.checked === 0 ? <span className="text-text-muted">None</span> : (
                      <StateSelect label={`${column.title}: checked cards`} value={model.mappings[index]!.checked} disabled={busy}
                        onChange={(state) => model.setMapping(index, "checked", state)} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-1 text-meta text-text-muted">
          Each issue&apos;s description keeps the card text, its checkbox and the note column name.{" "}
          <button type="button" className="text-accent underline" aria-expanded={titlesOpen} aria-controls={titlesId}
            onClick={() => setTitlesOpen((open) => !open)}>
            Review {plural(model.selectedCount, "title")}
          </button>
        </p>
        {titlesOpen && (
          <ul id={titlesId} className="mt-2 flex max-h-64 flex-col gap-2 overflow-auto rounded-md border border-border-subtle p-2">
            {preview.cards.map((card, position) => {
              const title = model.titles[position] ?? "";
              const tooLong = title.trim().length > BOARD_TITLE_MAX;
              const empty = title.trim() === "";
              const selected = model.selected.has(card.index);
              return (
                <li key={card.index} className="flex items-start gap-2">
                  <input type="checkbox" className="mt-2" checked={selected} onChange={() => model.toggleCard(card.index)}
                    aria-label={`Copy card on line ${card.line}`} />
                  <div className="min-w-0 flex-1">
                    <input type="text" value={title} aria-label={`Title for the card on line ${card.line}`} disabled={!selected}
                      aria-invalid={selected && (tooLong || empty)} onChange={(event) => model.setTitle(position, event.target.value)}
                      className={cx(fieldClasses, "w-full")} />
                    {selected && (tooLong || empty) && (
                      <p className="mt-1 text-meta text-danger">{empty ? "Enter a title." : `Titles can be at most ${BOARD_TITLE_MAX} characters.`}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div>
        <div className="mb-1 flex items-center gap-2">
          <span className={cx(labelClasses, "mb-0 flex-1")}>Loss report</span>
          {preview.lossReport.length > 0
            ? <Badge tone="warning">{plural(preview.lossReport.length, "item")} not copied</Badge>
            : <Badge tone="success">Everything is copied</Badge>}
        </div>
        {preview.lossReport.length > 0 && (
          <ul className="max-h-48 overflow-auto rounded-md border border-border-subtle text-control">
            {preview.lossReport.map((item) => (
              <li key={`${item.line}-${item.kind}`} className="flex gap-3 border-b border-border-subtle px-3 py-2 last:border-0">
                <span className="min-w-0 flex-1">
                  {LOSS_LABELS[item.kind]}
                  {item.excerpt && <> — <code className="break-all font-mono text-meta">{item.excerpt}</code></>}
                </span>
                <span className="shrink-0 text-meta text-text-muted">line {item.line}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {preview.lossReport.length > 0 && (
        <label className="flex items-center gap-2 text-control">
          <input type="checkbox" checked={model.acknowledged} onChange={(event) => model.setAcknowledged(event.target.checked)} />
          I&apos;ve reviewed what won&apos;t be copied
        </label>
      )}
    </fieldset>
  );
}

/**
 * Copy into Board (docs/design/board-legacy-notes.md, L1c; Canvas: Copy
 * from Notes › NoteCopy): review one Kanban note's copy (destination,
 * column mappings, titles, loss report) and copy it as issues. The note is
 * never changed; a later note edit doesn't sync. A View: every read and the
 * command come from `useNoteCopy`.
 */
export function CopyIntoBoardDialog({ rootId, path, noteTitle, onClose }: { rootId: string; path: string; noteTitle: string; onClose: () => void }) {
  const model = useNoteCopy(rootId, path);
  const inFlight = model.copy.status === "saving" || model.copy.status === "checking";
  const copied = model.copied;

  return (
    <Dialog open onClose={onClose} closeDisabled={inFlight} title={`Copy “${noteTitle}” into Board`} restoreFocus containKeys
      className="w-[720px] max-w-full">
      <div className="flex max-h-[70vh] flex-col gap-4 overflow-auto">
        {model.status === "loading" && <p role="status" className="text-control text-text-muted">Reading the note…</p>}
        {model.status === "error" && model.previewRefusal && (
          <Refusal refusal={model.previewRefusal} error={null} onRefresh={model.refreshPreview} alwaysRetry />
        )}
        {copied && (
          <div role="status" className="flex flex-col gap-2 rounded-md border border-border-subtle p-3">
            <p className="font-medium">
              Copied {plural(copied.result.copiedCount, "issue")}{copied.board ? ` to ${copied.board.name}` : ""}
            </p>
            <p className="text-control text-text-secondary">The note is unchanged. Later note edits don&apos;t sync.</p>
            {copied.board && (
              <div><Link href={`/board/${copied.board.id}`} className="text-accent underline">Open board</Link></div>
            )}
          </div>
        )}
        {model.status === "ready" && <Review model={model} noteTitle={noteTitle} />}
        {model.copyRefusal && <Refusal refusal={model.copyRefusal} error={model.copy.error} onRefresh={model.refreshPreview} />}
        <CommandOutcome status={model.copy.status} subject="copy" onCheckAgain={model.copy.checkAgain} />
        {copied && model.confirmAgain && (() => {
          // Name the board this copy will write to (the current choice),
          // not the one the previous copy went to.
          const destination = model.boards.find((board) => board.id === model.targetBoardId);
          return (
            <p role="note" className="text-control text-text-secondary">
              Copying again creates {plural(model.selectedCount, "more issue")}{destination ? ` on ${destination.name}` : ""}.
            </p>
          );
        })()}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
        <span className="text-meta text-text-muted">The note isn&apos;t changed.</span>
        <span className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={inFlight}>{copied ? "Done" : "Cancel"}</Button>
          {copied && !model.confirmAgain ? (
            <Button variant="secondary" size="sm" onClick={() => model.setConfirmAgain(true)}>Copy again…</Button>
          ) : (
            <Button size="sm" disabled={!model.canCopy} onClick={model.submitCopy}>
              {copied ? "Copy again" : `Copy ${plural(model.selectedCount, "issue")}`}
            </Button>
          )}
        </span>
      </div>
    </Dialog>
  );
}
