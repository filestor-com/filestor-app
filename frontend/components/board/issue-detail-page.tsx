"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Archive, ArchiveRestore, CircleDot } from "lucide-react";
import { backToBoardHref, BOARD_DIRECTORY_PATH } from "@/lib/board/location";
import { boardErrorMessage } from "@/lib/board/errors";
import { PageHeader } from "@/components/shell/page-header";
import { useStorageCrumb } from "@/components/shell/use-storage-crumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { cx, focusRing } from "@/components/ui/styles";
import { CommandOutcome } from "./command-outcome";
import { IssueActivity } from "./issue-activity";
import { IssueComments } from "./issue-comments";
import { IssueFields } from "./issue-fields";
import { IssueTextField } from "./issue-text-field";
import { useBoardComments } from "./use-board-comments";
import { useBoardEditor } from "./use-board-editor";
import { useBoardIssue, type BoardIssueModel } from "./use-board-issue";
import { useBoardAssignees } from "./use-board-assignees";
import { useBoardLayout } from "./use-board-layout";
import { BoardStatesError } from "./board-states-error";
import type { Board, BoardIssue } from "@filestor/shared/boards";
import { BoardRichText } from "./board-rich-text";
import { useBoardAssets } from "./use-board-assets";
import { LinkedTickets } from "@/components/issues/linked-tickets";
import { IssuePullRequests } from "./issue-pull-requests";
import { useIssuePullRequests } from "./use-issue-pull-requests";

/**
 * `/board/:id/issues/:issueId` (docs/design/board-native-ui.md § Navigation):
 * a full page on every width, with Back to its board (and the filtered
 * view it came from). An unreadable or deleted issue shows nothing cached.
 */
export function IssueDetailPage({ boardId, issueId }: { boardId: string; issueId: string }) {
  const params = useSearchParams();
  const model = useBoardIssue(boardId, issueId);
  const backHref = backToBoardHref(boardId, params.get("back"));

  if (model.status === "notFound") {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-6 sm:px-10">
        <PageHeader title="Issue unavailable" />
        <p className="text-control text-text-secondary">This issue doesn&apos;t exist or you no longer have access to it.</p>
        <Link href={BOARD_DIRECTORY_PATH} className={cx("w-fit text-control text-accent underline", focusRing)}>Back to Board</Link>
      </div>
    );
  }
  if (model.status !== "ready" || !model.issue || !model.board) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-6 sm:px-10">
        {model.status === "loading" && <p role="status" className="text-control text-text-muted">Loading issue…</p>}
        {model.status === "error" && <ErrorBanner>This issue couldn&apos;t be loaded. <Button size="sm" onClick={model.retry}>Retry</Button></ErrorBanner>}
      </div>
    );
  }
  return <IssueDetail key={model.issue.id} model={model} board={model.board} issue={model.issue} backHref={backHref} />;
}

function IssueDetail({ model, board, issue, backHref }: { model: BoardIssueModel; board: Board; issue: BoardIssue; backHref: string }) {
  const storageCrumb = useStorageCrumb("board", board);
  // PRLINK L2: a board issue shows the pull requests naming its key while
  // the board links a repository's pull requests (its summary is non-null).
  const linksPullRequests = issue.pullRequests !== null;
  const pullRequests = useIssuePullRequests(board.id, issue.id, linksPullRequests);
  const editor = useBoardEditor(board.id, issue, model.applyIssue, model.refetchIssue);
  const comments = useBoardComments(board.id, issue.id, model.refetchComments, model.applyIssue, model.revealComment);
  const assignees = useBoardAssignees(board.id, board.capabilities.write);
  const layout = useBoardLayout(board.id);
  const archived = issue.archivedAt !== null;
  const canWrite = board.capabilities.write && board.archivedAt === null;
  const editable = canWrite && !archived;
  // One upload queue per editor: the comment composer and the description.
  const uploads = editable && board.capabilities.uploads;
  const composerAssets = useBoardAssets(board.id, issue.id, uploads, comments.composer.appendText);
  // The description's queue lives as long as its editing session: Cancel or
  // a save closes it, cancelling what is pending, so a late image never lands
  // in a discarded or later draft.
  const descriptionAssets = useBoardAssets(board.id, issue.id, uploads && editor.description.editing, editor.description.appendText);

  // A refused pull request read: the issue is no longer readable, so
  // nothing cached shows while the page reads it again.
  if (pullRequests.accessLost) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-6 sm:px-10">
        <PageHeader title="Issue unavailable" />
        <p className="text-control text-text-secondary">This issue doesn&apos;t exist or you no longer have access to it.</p>
        <Link href={BOARD_DIRECTORY_PATH} className={cx("w-fit text-control text-accent underline", focusRing)}>Back to Board</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 sm:px-10">
      <PageHeader
        crumbs={[storageCrumb, { name: board.name, href: backHref }]}
        icon={<CircleDot size={20} aria-hidden="true" />}
        title={issue.title}
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <span>{issue.key}</span>
            {archived && <Badge>Archived</Badge>}
          </span>
        }
        actions={canWrite && (
          <Button onClick={() => model.setArchived(!archived)} disabled={model.archive.busy}>
            {archived ? <><ArchiveRestore size={16} aria-hidden="true" /> Restore</> : <><Archive size={16} aria-hidden="true" /> Archive</>}
          </Button>
        )}
      />
      <CommandOutcome status={model.archive.status} subject={archived ? "restore" : "archive"} onCheckAgain={model.archive.checkAgain} />
      {model.archive.status === "failed" && (
        <ErrorBanner onDismiss={model.archive.dismissError}>{boardErrorMessage(model.archive.error, "That change couldn't be saved.")}</ErrorBanner>
      )}
      {archived && <ErrorBanner tone="info">This issue is archived and read-only. Restore it to edit.</ErrorBanner>}
      {editable && <BoardStatesError layout={layout} />}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <IssueTextField label="Title" field={editor.title} value={issue.title} canEdit={editable} multiline={false}
            display={<span className="sr-only">Title: {issue.title}</span>} />
          {!archived && !board.archivedAt && <LinkedTickets board={board.id} issue={issue.id}
            archiveRev={issue.revisions.archive} editable={editable} />}
          {linksPullRequests && <IssuePullRequests model={pullRequests} rollup={issue.pullRequests} canManage={board.capabilities.manage} />}
          <div className="flex flex-col gap-2">
            <IssueTextField label="Description" field={editor.description} value={issue.description} canEdit={editable} multiline uploads={descriptionAssets}
              display={issue.description
                ? <BoardRichText text={issue.description} assetUrl={composerAssets.assetUrl} />
                : <p className="text-control text-text-muted">No description.</p>} />
          </div>
          <IssueComments comments={model.comments} uploads={composerAssets} openQuestionId={issue.openQuestion?.commentId ?? null} status={model.commentsStatus} onRetry={model.retryComments} model={comments}
            canComment={editable} canManage={board.capabilities.manage} hasMore={model.moreComments} onLoadMore={model.loadMoreComments} />
          <IssueActivity activity={model.activity} status={model.activityStatus} onRetry={model.retryActivity}
            hasMore={model.moreActivity} onLoadMore={model.loadMoreActivity} />
        </div>
        <aside aria-label="Issue fields" className="flex flex-col gap-4">
          <IssueFields issue={issue} states={layout.states} editor={editor} editable={editable} assignees={assignees} />
        </aside>
      </div>
    </div>
  );
}
