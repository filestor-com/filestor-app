"use client";

import { useState } from "react";
import type { BoardFieldConflict, BoardIssue, BoardIssueFieldValues } from "@filestor/shared/boards";
import { ApiError } from "@/lib/api-error";
import { useBoardActions } from "@/lib/hooks";
import { FIELD_REVISION, fieldValue, type BoardIssuePatchField } from "@/lib/board/revisions";
import { boardErrorMessage } from "@/lib/board/errors";
import { useIdempotentCommand, type CommandStatus } from "./use-idempotent-command";
import { appendReference } from "@/lib/board/upload-queue";
import { isStateMissing, useBoardLayoutRefresh } from "./use-board-layout";

/** Status is edited as the issue's board state, by ID
 *  (docs/design/board-custom-states.md). */
type ScalarField = "stateId" | "priority" | "assigneeMemberId" | "dueDate";
type TextField = "title" | "description";

const FIELD_NAMES: Record<BoardIssuePatchField, string> = {
  title: "title", description: "description", state: "status", stateId: "status", priority: "priority", assigneeMemberId: "assignee", dueDate: "due date",
};

/** The server's current value from a field conflict, if it names `field`. */
export function conflictFor(error: unknown, field: BoardIssuePatchField | "body"): { value: unknown; revision: string } | null {
  if (!(error instanceof ApiError) || error.code !== "BOARD_FIELD_CONFLICT") return null;
  const conflict = error.conflict as BoardFieldConflict | undefined;
  return conflict?.fields?.[field] ?? null;
}

interface Save<V> { value: V; revision: string }

export interface ScalarFieldModel<V> {
  /** The pending value while saving, else the issue's. */
  readonly value: V;
  readonly status: CommandStatus;
  readonly error: string | null;
  save(value: V): void;
  checkAgain(): void;
}

export interface TextFieldModel {
  /** Adds a ready image reference to the draft, keeping what was typed. */
  appendText(text: string): void;
  readonly editing: boolean;
  readonly draft: string;
  readonly status: CommandStatus;
  readonly error: string | null;
  /** Someone else's newer text, shown beside the draft until resolved. */
  readonly conflict: { value: string; revision: string } | null;
  edit(): void;
  setDraft(value: string): void;
  save(): void;
  cancel(): void;
  checkAgain(): void;
  /** Keep the draft, now based on the current revision; Save checks again. */
  keepMine(): void;
  /** Discard the draft for the current text (the view confirms first). */
  useCurrent(): void;
}

export interface BoardEditorModel {
  /** The issue's board state, by ID. */
  readonly stateId: ScalarFieldModel<string>;
  readonly priority: ScalarFieldModel<BoardIssueFieldValues["priority"]>;
  readonly assigneeMemberId: ScalarFieldModel<string | null>;
  readonly dueDate: ScalarFieldModel<string | null>;
  readonly title: TextFieldModel;
  readonly description: TextFieldModel;
}

function usePatch<V>(boardId: string, issue: BoardIssue, field: BoardIssuePatchField, onSaved: (issue: BoardIssue) => void, onFailure: (error: unknown) => void) {
  const boards = useBoardActions();
  return useIdempotentCommand(
    ({ value, revision }: Save<V>, key: string) => boards.patchIssue(boardId, issue.id, { set: { [field]: value }, expected: { [field]: revision } }, key),
    (saved) => onSaved(saved),
    { onFailure: (error) => onFailure(error) },
  );
}

function useScalar<V>(boardId: string, issue: BoardIssue, field: ScalarField, apply: (issue: BoardIssue) => void, refetch: () => void): ScalarFieldModel<V> {
  const [pending, setPending] = useState<{ value: V } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refreshLayout = useBoardLayoutRefresh(boardId);
  const command = usePatch<V>(boardId, issue, field, (saved) => { apply(saved); setPending(null); }, (failure) => {
    // Roll back only this field and read the current value again; a state
    // removed meanwhile reads the board's states again too.
    setPending(null);
    if (isStateMissing(failure)) refreshLayout();
    setError(conflictFor(failure, field)
      ? `Someone else changed the ${FIELD_NAMES[field]}. Showing the current value.`
      : boardErrorMessage(failure, `The ${FIELD_NAMES[field]} couldn't be saved.`));
    refetch();
  });
  return {
    value: pending ? pending.value : fieldValue(issue, field) as V,
    status: command.status,
    error,
    save: (value: V) => {
      // An unavailable stored assignee reads as null but is still set:
      // clearing it is a real change.
      const clearsUnavailable = field === "assigneeMemberId" && value === null && issue.assigneeUnavailable;
      if (command.busy || (Object.is(value, fieldValue(issue, field)) && !clearsUnavailable)) return;
      setError(null);
      setPending({ value });
      command.submit({ value, revision: issue.revisions[FIELD_REVISION[field]] });
    },
    checkAgain: command.checkAgain,
  };
}

function useText(boardId: string, issue: BoardIssue, field: TextField, apply: (issue: BoardIssue) => void): TextFieldModel {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [base, setBase] = useState("0");
  const [conflict, setConflict] = useState<{ value: string; revision: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const command = usePatch<string>(boardId, issue, field, (saved) => {
    apply(saved);
    setEditing(false);
    setConflict(null);
  }, (failure) => {
    const current = conflictFor(failure, field);
    if (current) setConflict({ value: String(current.value ?? ""), revision: current.revision });
    else setError(boardErrorMessage(failure, `The ${FIELD_NAMES[field]} couldn't be saved.`));
  });
  return {
    editing, draft, status: command.status, error, conflict,
    edit: () => {
      setDraft(issue[field]);
      setBase(issue.revisions[FIELD_REVISION[field]]);
      setConflict(null);
      setError(null);
      setEditing(true);
    },
    setDraft: (value) => { setError(null); setDraft(value); },
    appendText: (text) => setDraft((current) => appendReference(current, text)),
    save: () => {
      if (command.busy || conflict) return;
      if (field === "title" && draft.trim() === "") { setError("A title is required."); return; }
      setError(null);
      command.submit({ value: field === "title" ? draft.trim() : draft, revision: base });
    },
    cancel: () => {
      // A save without a definite answer (saving, checking, unknown) keeps
      // its key and Check again until it resolves.
      if (command.busy) return;
      command.reset();
      setEditing(false);
      setConflict(null);
      setError(null);
    },
    checkAgain: command.checkAgain,
    keepMine: () => {
      if (!conflict) return;
      setBase(conflict.revision);
      setConflict(null);
    },
    useCurrent: () => {
      if (!conflict) return;
      // The current version becomes the page's value at once (merged by
      // revision), so it shows and a later edit starts from it.
      apply({ ...issue, [field]: conflict.value, revisions: { ...issue.revisions, [FIELD_REVISION[field]]: conflict.revision } });
      setDraft(conflict.value);
      setBase(conflict.revision);
      setConflict(null);
      setEditing(false);
    },
  };
}

/**
 * The issue editor (docs/design/board-native-ui.md § Commands): scalars save
 * on selection through per-field patches checked against that field's
 * revision, rolling back only a refused field; title and description keep a
 * draft with explicit Save/Cancel, and a conflict keeps both texts until the
 * member keeps their draft (rebased) or uses the current version.
 */
export function useBoardEditor(boardId: string, issue: BoardIssue, apply: (issue: BoardIssue) => void, refetch: () => void): BoardEditorModel {
  return {
    stateId: useScalar(boardId, issue, "stateId", apply, refetch),
    priority: useScalar(boardId, issue, "priority", apply, refetch),
    assigneeMemberId: useScalar(boardId, issue, "assigneeMemberId", apply, refetch),
    dueDate: useScalar(boardId, issue, "dueDate", apply, refetch),
    title: useText(boardId, issue, "title", apply),
    description: useText(boardId, issue, "description", apply),
  };
}
