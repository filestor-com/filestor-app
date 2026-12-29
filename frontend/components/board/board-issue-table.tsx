"use client";

import Link from "next/link";
import type { BoardIssue } from "@filestor/shared/boards";
import { BOARD_PRIORITY_LABELS } from "@/lib/board/filters";
import { issueStateName, type BoardColumnState } from "@/lib/board/states";
import { Badge } from "@/components/ui/badge";
import { useCardLinks } from "@/components/issues/use-lineage";
import { cx, focusRing } from "@/components/ui/styles";

const DUE_FORMAT = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** A `YYYY-MM-DD` due date as a calendar day, the same in every time zone. */
export function formatDueDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : DUE_FORMAT.format(date);
}

export function issueRowId(issueId: string): string {
  return `board-issue-${issueId}`;
}

/** The list layout's semantic table: key, title, status (the board
 *  state's name), priority, assignee and due date, in the order the server
 *  returned. */
export function BoardIssueTable({ issues, states, caption, hrefFor }: {
  issues: readonly BoardIssue[];
  /** The board's states; null while they load (categories show). */
  states: readonly BoardColumnState[] | null;
  caption: string;
  hrefFor: (issue: BoardIssue) => string;
}) {
  const cell = "px-3 py-2 text-left align-top";
  const linked = useCardLinks(issues[0]?.boardId ?? "", issues);
  return (
    <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border-subtle">
      <table className="w-full min-w-[640px] border-collapse text-control">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-meta text-text-muted">
          <tr className="border-b border-border-subtle">
            <th scope="col" className={cell}>Key</th>
            <th scope="col" className={cell}>Title</th>
            <th scope="col" className={cell}>Status</th>
            <th scope="col" className={cell}>Priority</th>
            <th scope="col" className={cell}>Assignee</th>
            <th scope="col" className={cell}>Due</th>
          </tr>
        </thead>
        <tbody>
          {issues.map((issue) => (
            <tr key={issue.id} className="border-b border-border-subtle last:border-b-0">
              <th scope="row" className={cx(cell, "whitespace-nowrap font-medium text-text-secondary")}>
                {/* Focus target after Create issue. */}
                <Link id={issueRowId(issue.id)} href={hrefFor(issue)} className={cx("rounded hover:underline", focusRing)}>{issue.key}</Link>
              </th>
              <td className={cx(cell, "min-w-0 text-text-primary [overflow-wrap:anywhere]")}>
                <Link href={hrefFor(issue)} tabIndex={-1} className="hover:underline">{issue.title}</Link>
                {linked.has(issue.id) && <p className="break-all font-mono text-meta text-accent">{linked.get(issue.id)?.join(" · ")}</p>}
                {issue.archivedAt && <Badge className="ml-2">Archived</Badge>}
                {issue.openQuestion && <Badge tone="warning" className="ml-2">Needs input</Badge>}
              </td>
              <td className={cx(cell, "whitespace-nowrap")}>{issueStateName(states, issue)}</td>
              <td className={cx(cell, "whitespace-nowrap")}>{BOARD_PRIORITY_LABELS[issue.priority]}</td>
              <td className={cx(cell, "whitespace-nowrap")}>
                {issue.assignee ? issue.assignee.name : issue.assigneeUnavailable ? <span className="text-text-muted">Assignee can&apos;t edit</span> : <span className="text-text-muted">Unassigned</span>}
              </td>
              <td className={cx(cell, "whitespace-nowrap")}>{formatDueDate(issue.dueDate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
