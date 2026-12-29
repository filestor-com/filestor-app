"use client";

import { BOARD_PRIORITIES, type BoardAssignee, type BoardIssue, type BoardPriority } from "@filestor/shared/boards";
import { BOARD_PRIORITY_LABELS } from "@/lib/board/filters";
import { issueStateName, type BoardColumnState } from "@/lib/board/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatDueDate } from "./board-issue-table";
import type { BoardEditorModel, ScalarFieldModel } from "./use-board-editor";

/** The picker value for a stored assignee who can't edit the board now. */
const UNAVAILABLE_ASSIGNEE = "__unavailable__";

function FieldNote<V>({ field, subject }: { field: ScalarFieldModel<V>; subject: string }) {
  if (field.status === "saving") return <p role="status" className="text-meta text-text-muted">Saving…</p>;
  if (field.status === "checking") return <p role="status" className="text-meta text-text-muted">Checking whether the {subject} was saved…</p>;
  if (field.status === "unknown") {
    return (
      <p role="status" className="text-meta text-text-muted">
        We couldn&apos;t confirm the {subject}. <Button size="sm" variant="ghost" onClick={field.checkAgain}>Check again</Button>
      </p>
    );
  }
  return field.error ? <p role="alert" className="text-meta text-danger">{field.error}</p> : null;
}

function ReadOnly({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-meta text-text-muted">{label}</dt>
      <dd className="text-control text-text-primary">{value}</dd>
    </div>
  );
}

/**
 * Status, priority, assignee and due date. Writers save each on selection
 * (or when the date field loses focus); viewers see the values only. The
 * assignee picker lists write-capable members by name. Status names the
 * board's states (docs/design/board-custom-states.md), or the issue's
 * category while they load.
 */
export function IssueFields({ issue, states, editor, editable, assignees }: {
  issue: BoardIssue;
  /** The board's states; null while they load. */
  states: readonly BoardColumnState[] | null;
  editor: BoardEditorModel;
  editable: boolean;
  assignees: readonly BoardAssignee[];
}) {
  const assigneeName = issue.assignee?.name ?? (issue.assigneeUnavailable ? "Assignee can't edit" : "Unassigned");
  if (!editable) {
    return (
      <dl className="flex flex-col gap-3">
        <ReadOnly label="Status" value={issueStateName(states, issue)} />
        <ReadOnly label="Priority" value={BOARD_PRIORITY_LABELS[issue.priority]} />
        <ReadOnly label="Assignee" value={assigneeName} />
        <ReadOnly label="Due date" value={formatDueDate(issue.dueDate)} />
      </dl>
    );
  }
  const busy = (field: ScalarFieldModel<unknown>) => field.status !== "idle" && field.status !== "failed";
  const options = issue.assignee && !assignees.some((member) => member.memberId === issue.assignee!.memberId)
    ? [issue.assignee, ...assignees] : assignees;
  // The value shown is always a choice: the issue's own state, by its
  // category's name, while the states load or if the layout read predates it.
  const statusValue = editor.stateId.value;
  const stateOptions = states?.some((state) => state.id === statusValue)
    ? states
    : [{ id: statusValue, name: issueStateName(states, issue) }, ...(states ?? [])];
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Select label="Status" value={statusValue} disabled={states === null || busy(editor.stateId)} className="w-full"
          onChange={(event) => editor.stateId.save(event.target.value)}>
          {stateOptions.map((state) => <option key={state.id} value={state.id}>{state.name}</option>)}
        </Select>
        <FieldNote field={editor.stateId} subject="status" />
      </div>
      <div>
        <Select label="Priority" value={String(editor.priority.value)} disabled={busy(editor.priority)} className="w-full"
          onChange={(event) => editor.priority.save(Number(event.target.value) as BoardPriority)}>
          {BOARD_PRIORITIES.map((value) => <option key={value} value={value}>{BOARD_PRIORITY_LABELS[value]}</option>)}
        </Select>
        <FieldNote field={editor.priority} subject="priority" />
      </div>
      <div>
        {/* A stored assignee who can't edit now isn't "Unassigned": it shows
            as its own choice, and choosing Unassigned clears it. */}
        <Select label="Assignee" value={editor.assigneeMemberId.value ?? (issue.assigneeUnavailable ? UNAVAILABLE_ASSIGNEE : "")}
          disabled={busy(editor.assigneeMemberId)} className="w-full"
          onChange={(event) => { if (event.target.value !== UNAVAILABLE_ASSIGNEE) editor.assigneeMemberId.save(event.target.value || null); }}>
          {issue.assigneeUnavailable && editor.assigneeMemberId.value === null && (
            <option value={UNAVAILABLE_ASSIGNEE} disabled>Assignee can&apos;t edit this board</option>
          )}
          <option value="">Unassigned</option>
          {options.map((member) => <option key={member.memberId} value={member.memberId}>{member.name}</option>)}
        </Select>
        {issue.assigneeUnavailable && <p className="text-meta text-text-muted">The stored assignee can&apos;t edit this board now.</p>}
        <FieldNote field={editor.assigneeMemberId} subject="assignee" />
      </div>
      <div>
        <Input type="date" label="Due date" defaultValue={editor.dueDate.value ?? ""} key={editor.dueDate.value ?? "none"}
          disabled={busy(editor.dueDate)} className="w-full"
          onBlur={(event) => editor.dueDate.save(event.target.value || null)} />
        <FieldNote field={editor.dueDate} subject="due date" />
      </div>
    </div>
  );
}
