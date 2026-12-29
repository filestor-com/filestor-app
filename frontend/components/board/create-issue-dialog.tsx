"use client";

import { useId, useState, type FormEvent } from "react";
import { BOARD_PRIORITIES, BOARD_STATE_LABELS, BOARD_TITLE_MAX, type BoardPriority } from "@filestor/shared/boards";
import { BOARD_PRIORITY_LABELS } from "@/lib/board/filters";
import type { BoardColumnState } from "@/lib/board/states";
import { boardErrorMessage } from "@/lib/board/errors";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cx, fieldClasses, labelClasses } from "@/components/ui/styles";
import { CommandOutcome } from "./command-outcome";
import type { BoardListModel } from "./use-board-list";
import { useCreateIssueState } from "./use-create-issue-state";

/**
 * Create issue (docs/design/board-native-ui.md § Commands): a title is
 * required; it starts in the board's first Todo state (or the column it was
 * opened from) with no priority, assignee or due date. Status lists the
 * board's states (docs/design/board-custom-states.md); while they load it
 * shows Todo and the server picks the first Todo state. The draft stays
 * through a failure or an unconfirmed save; Save runs once.
 */
export function CreateIssueDialog({ command, states, initialStateId = null, onClose }: {
  command: BoardListModel["createIssue"];
  /** The board's states; null while they load. */
  states: readonly BoardColumnState[] | null;
  /** The column it was opened from, else the first Todo state. */
  initialStateId?: string | null;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const { stateId, choose: setStateId } = useCreateIssueState(states, initialStateId);
  const [priority, setPriority] = useState<BoardPriority>(0);
  const descriptionId = useId();
  const inFlight = command.status === "saving" || command.status === "checking";
  const canSubmit = !command.busy && title.trim() !== "";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    command.submit({ title: title.trim(), description: description.trim() || undefined, ...(stateId === null ? {} : { stateId }), priority });
  };
  const edit = (apply: () => void) => {
    command.dismissError();
    apply();
  };

  return (
    <Dialog open onClose={onClose} closeDisabled={inFlight} title="Create issue" restoreFocus containKeys>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <fieldset disabled={command.busy} className="flex flex-col gap-4">
          <Input label="Title" value={title} maxLength={BOARD_TITLE_MAX} autoFocus className="w-full"
            onChange={(event) => edit(() => setTitle(event.target.value))} />
          <div>
            <label htmlFor={descriptionId} className={labelClasses}>Description (optional)</label>
            <textarea id={descriptionId} value={description} rows={5}
              onChange={(event) => edit(() => setDescription(event.target.value))}
              className={cx(fieldClasses, "block w-full py-2")} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select label="Status" value={stateId ?? ""} disabled={states === null} className="w-full"
              onChange={(event) => edit(() => setStateId(event.target.value))}>
              {states === null
                ? <option value={stateId ?? ""}>{BOARD_STATE_LABELS.todo}</option>
                : states.map((state) => <option key={state.id} value={state.id}>{state.name}</option>)}
            </Select>
            <Select label="Priority" value={String(priority)} className="w-full"
              onChange={(event) => edit(() => setPriority(Number(event.target.value) as BoardPriority))}>
              {BOARD_PRIORITIES.map((value) => <option key={value} value={value}>{BOARD_PRIORITY_LABELS[value]}</option>)}
            </Select>
          </div>
        </fieldset>
        <CommandOutcome status={command.status} subject="issue" onCheckAgain={command.checkAgain} />
        {command.status === "failed" && (
          <ErrorBanner onDismiss={command.dismissError}>{boardErrorMessage(command.error, "The issue couldn't be created.")}</ErrorBanner>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose} disabled={inFlight}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!canSubmit}>
            {command.status === "saving" ? "Creating…" : "Create issue"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
