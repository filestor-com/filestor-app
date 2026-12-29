"use client";

import { boardErrorMessage } from "@/lib/board/errors";
import { useEffect, useId, useRef, useState } from "react";
import { BOARD_TOKEN_WORK_AVAILABLE, boardClientDisplayName, type BoardComment } from "@filestor/shared/boards";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Badge } from "@/components/ui/badge";
import { cx, fieldClasses, focusRing, labelClasses } from "@/components/ui/styles";
import { CommandOutcome } from "./command-outcome";
import { TextConflict } from "./issue-text-field";
import { IMAGES_NOT_ENABLED, refusePastedImages } from "./paste-images";
import type { BoardCommentsModel, QuestionAnswerModel } from "./use-board-comments";
import type { BoardAssetsModel } from "./use-board-assets";
import { BoardRichText } from "./board-rich-text";
import { ImageUploadControls, pastedImages } from "./image-upload-controls";

/**
 * Comments (docs/design/board-native-ui.md § Commands). Writers on an active
 * issue get the composer and Edit on their own comments. Authors have
 * Remove my comment; managers Redact comment on any comment, archived
 * issues included. Removal is confirmed and leaves "Comment removed".
 */
export function IssueComments({ comments, uploads, openQuestionId, status, onRetry, model, canComment, canManage, hasMore, onLoadMore }: {
  comments: readonly BoardComment[];
  /** The composer's image uploads (A1), and the image addresses. */
  uploads: BoardAssetsModel;
  /** The issue's open question, which Mark answered applies to. */
  openQuestionId: string | null;
  /** The comments read on its own: "No comments yet" only once it succeeded. */
  status: "loading" | "ready" | "error";
  onRetry: () => void;
  model: BoardCommentsModel;
  canComment: boolean;
  canManage: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
}) {
  const composerId = useId();
  const [removing, setRemoving] = useState<BoardComment | null>(null);
  const [pasteRefused, setPasteRefused] = useState(false);
  const { composer, edit, answer } = model;
  const composerBusy = composer.command.busy;
  // View newer question: the ViewModel loads it, the view moves focus once
  // per request, as soon as that comment is rendered.
  const focusRequest = answer.focusRequest;
  const focused = useRef(0);
  useEffect(() => {
    if (!focusRequest || focused.current === focusRequest.nonce) return;
    const element = document.getElementById(commentElementId(focusRequest.commentId));
    if (!element) return;
    focused.current = focusRequest.nonce;
    element.focus();
  }, [focusRequest, comments]);

  return (
    <section aria-labelledby={`${composerId}-heading`} className="flex flex-col gap-3">
      <h2 id={`${composerId}-heading`} className="text-h2 font-medium text-text-primary">Comments</h2>
      {status === "loading" && comments.length === 0 && <p role="status" className="text-control text-text-muted">Loading comments…</p>}
      {status === "error" && comments.length === 0 && (
        <ErrorBanner>Comments couldn&apos;t be loaded. <Button size="sm" onClick={onRetry}>Retry</Button></ErrorBanner>
      )}
      {status === "ready" && comments.length === 0 && <p className="text-control text-text-muted">No comments yet.</p>}
      {/* A removal whose answer was lost stays visible with Check again. */}
      <CommandOutcome status={model.redact.status} subject="comment removal" onCheckAgain={model.redact.checkAgain} />
      {model.redact.status === "failed" && (
        <ErrorBanner onDismiss={model.redact.dismissError}>{boardErrorMessage(model.redact.error, "The comment couldn't be removed.")}</ErrorBanner>
      )}
      <ol className="flex flex-col gap-3">
        {comments.map((comment) => {
          const mine = comment.author?.userId === model.userId && model.userId !== null;
          const removed = comment.redactedAt !== null;
          return (
            <li key={comment.id} id={commentElementId(comment.id)} tabIndex={-1}
              aria-label={`${comment.intent === "question" ? "Question" : "Comment"} by ${comment.author?.name ?? "a former member"}`}
              className={cx("flex flex-col gap-1 rounded-[var(--radius-panel)] border p-3", openQuestionId === comment.id ? "border-warning" : "border-border-subtle", focusRing)}>
              <p className="flex flex-wrap items-center gap-x-1 text-meta text-text-muted">
                <span className="font-medium text-text-secondary">{comment.author?.name ?? "Former member"}</span>
                {clientNote(comment) && <span className="text-accent">{clientNote(comment)}</span>}
                <span>· {formatDateTime(comment.createdAt)}</span>
                {comment.updatedAt !== comment.createdAt && !removed && <span>· edited</span>}
                {questionLabel(comment) && <Badge tone={comment.question?.state === "open" ? "warning" : "neutral"}>{questionLabel(comment)}</Badge>}
              </p>
              {removed && <p className="text-control italic text-text-muted">Comment removed</p>}
              {!removed && edit.commentId === comment.id ? (
                <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); edit.save(); }}>
                  <textarea aria-label="Edit comment" value={edit.draft} rows={4} autoFocus
                    disabled={edit.status === "saving" || edit.status === "checking" || edit.status === "unknown"}
                    onChange={(event) => edit.setDraft(event.target.value)}
                    onPaste={(event) => setPasteRefused(refusePastedImages(event))}
                    className={cx(fieldClasses, "block w-full py-2")} />
                  {edit.conflict && <TextConflict subject="comment" current={edit.conflict.value} onKeepMine={edit.keepMine} onUseCurrent={edit.useCurrent} />}
                  <CommandOutcome status={edit.status} subject="comment" onCheckAgain={edit.checkAgain} />
                  {edit.error && <ErrorBanner>{edit.error}</ErrorBanner>}
                  <div className="flex gap-2">
                    <Button type="submit" size="sm" variant="primary" disabled={edit.status !== "idle" && edit.status !== "failed" || edit.conflict !== null}>Save</Button>
                    <Button size="sm" onClick={edit.cancel} disabled={!edit.canStart}>Cancel</Button>
                  </div>
                </form>
              ) : !removed && (
                <BoardRichText text={comment.body ?? ""} assetUrl={uploads.assetUrl} />
              )}
              {!removed && edit.commentId !== comment.id && (
                <div className="flex flex-wrap gap-1">
                  {mine && canComment && <Button size="sm" variant="ghost" disabled={!edit.canStart} onClick={() => edit.start(comment)}>Edit</Button>}
                  {mine && <Button size="sm" variant="ghost" onClick={() => setRemoving(comment)}>Remove my comment</Button>}
                  {!mine && canManage && <Button size="sm" variant="ghost" onClick={() => setRemoving(comment)}>Redact comment</Button>}
                  {canComment && openQuestionId === comment.id && (
                    <Button size="sm" disabled={answer.command.busy} onClick={() => answer.markAnswered(comment.id)}>
                      {answer.command.status === "saving" && answer.questionId === comment.id ? "Marking answered…" : "Mark answered"}
                    </Button>
                  )}
                </div>
              )}
              {answer.questionId === comment.id && <AnswerOutcome model={answer} comment={comment} userId={model.userId} />}
            </li>
          );
        })}
      </ol>
      {hasMore && <Button size="sm" onClick={onLoadMore}>Load more comments</Button>}
      {model.redactError && <ErrorBanner>{model.redactError}</ErrorBanner>}
      {canComment && (
        <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); composer.submit(); }}>
          <label htmlFor={composerId} className={labelClasses}>{composer.asQuestion ? "Ask a question" : "Add a comment"}</label>
          <textarea id={composerId} value={composer.draft} rows={4} disabled={composerBusy}
            onChange={(event) => { setPasteRefused(false); composer.setDraft(event.target.value); }}
            onPaste={(event) => {
              if (!uploads.enabled) { setPasteRefused(refusePastedImages(event)); return; }
              const files = pastedImages(event);
              if (files.length > 0) uploads.add(files);
            }}
            className={cx(fieldClasses, "block w-full py-2")} />
          {pasteRefused && <p role="status" className="text-meta text-text-muted">{IMAGES_NOT_ENABLED}</p>}
          <ImageUploadControls assets={uploads} disabled={composerBusy} />
          <CommandOutcome status={composer.command.status} subject="comment" onCheckAgain={composer.command.checkAgain} />
          {composer.error && <ErrorBanner>{composer.error}</ErrorBanner>}
          {/* A question is the issue's open question until someone else
              replies or marks it answered; it notifies no one. */}
          <label className="flex items-center gap-2 text-control">
            <input type="checkbox" checked={composer.asQuestion} disabled={composerBusy} onChange={(event) => composer.setAsQuestion(event.target.checked)} />
            Ask as a question (shows as Needs input until answered)
          </label>
          <div>
            <Button type="submit" variant="primary" size="sm" disabled={composerBusy || uploads.busy}>
              {composer.command.status === "saving" ? "Posting…" : composer.asQuestion ? "Post question" : "Post comment"}
            </Button>
          </div>
        </form>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={removing?.author?.userId === model.userId ? "Remove your comment?" : "Redact this comment?"}
        message="The comment's text is removed for everyone and can't be restored."
        confirmLabel={removing?.author?.userId === model.userId ? "Remove comment" : "Redact comment"}
        danger
        pending={model.redact.busy}
        onConfirm={() => { if (removing) model.redact.submit(removing); setRemoving(null); }}
        onCancel={() => setRemoving(null)}
      />
    </section>
  );
}

export function commentElementId(commentId: string): string {
  return `board-comment-${commentId}`;
}

/** "via Claude Code" for token work, only once agents can work on boards
 *  (W-08); "API" for labels outside the allowlist. */
function clientNote(comment: BoardComment): string | null {
  if (!BOARD_TOKEN_WORK_AVAILABLE || comment.origin !== "token") return null;
  return `via ${boardClientDisplayName(comment.clientLabel) ?? "API"}`;
}

/** The question's stored state, as it reads after a reload. */
function questionLabel(comment: BoardComment): string | null {
  const question = comment.question;
  if (comment.intent !== "question" || !question) return null;
  if (question.state === "open") return "Question · open";
  if (question.state === "replaced") return "Question · replaced by a newer question";
  return question.resolvedBy ? `Question · answered by ${question.resolvedBy.name}` : "Question · answered";
}

/** Mark answered's outcome for one question (Canvas: AgentActions 1–6). */
function AnswerOutcome({ model, comment, userId }: { model: QuestionAnswerModel; comment: BoardComment; userId: string | null }) {
  const status = model.command.status;
  if (status === "checking") return <p role="status" className="text-meta text-text-muted">Checking whether it was marked answered…</p>;
  if (status === "unknown") {
    return (
      <ErrorBanner tone="info">
        <span role="status">We couldn&apos;t confirm whether it was marked answered.</span>{" "}
        <Button size="sm" onClick={model.command.checkAgain}>Check again</Button>
      </ErrorBanner>
    );
  }
  if (model.newerQuestionId) {
    return (
      <ErrorBanner onDismiss={model.dismiss}>
        <span role="alert">Not marked answered. A newer question is open.</span>{" "}
        <Button size="sm" disabled={model.viewingNewer} onClick={model.viewNewer}>{model.viewingNewer ? "Loading newer question…" : "View newer question"}</Button>
        {model.viewNewerError && <span role="alert" className="block">{model.viewNewerError}</span>}
      </ErrorBanner>
    );
  }
  if (status === "failed") {
    return (
      <ErrorBanner onDismiss={model.dismiss}>
        <span role="alert">Couldn&apos;t mark answered: {boardErrorMessage(model.command.error, "the server refused it")} The question is still open.</span>{" "}
        <Button size="sm" onClick={() => model.markAnswered(comment.id)}>Try again</Button>
      </ErrorBanner>
    );
  }
  // Someone else cleared it first (200, nothing changed): say who, no error.
  const resolution = comment.question;
  if (model.confirmedId === comment.id && resolution?.state === "answered"
    && (resolution.reason !== "marked" || (resolution.resolvedBy && resolution.resolvedBy.userId !== userId))) {
    const who = resolution.resolvedBy?.name ?? "Someone";
    return (
      <ErrorBanner tone="info" onDismiss={model.dismiss}>
        <span role="status">Already answered: {who} {resolution.reason === "reply" ? "replied" : "marked it answered"}.</span>
      </ErrorBanner>
    );
  }
  return null;
}
