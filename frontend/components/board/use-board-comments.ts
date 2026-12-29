"use client";

import { useState } from "react";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { BOARD_COMMENT_MAX_BYTES, type BoardComment, type BoardCommentIntent, type BoardCommentPage, type BoardIssue } from "@filestor/shared/boards";
import { ApiError } from "@/lib/api-error";
import { useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardErrorMessage } from "@/lib/board/errors";
import { conflictFor } from "./use-board-editor";
import { appendReference } from "@/lib/board/upload-queue";
import { boardIssueKey } from "./board-query-keys";
import { useIdempotentCommand, type CommandStatus, type IdempotentCommand } from "./use-idempotent-command";

/** Comment bodies are 1–16,384 UTF-8 bytes. */
export function commentBodyError(body: string): string | null {
  if (body.trim() === "") return "Write a comment first.";
  if (new TextEncoder().encode(body).length > BOARD_COMMENT_MAX_BYTES) return "This comment is too long.";
  return null;
}

export interface CommentEditModel {
  /** False while an edit's answer isn't definite: no other edit starts. */
  readonly canStart: boolean;
  readonly commentId: string | null;
  readonly draft: string;
  readonly status: CommandStatus;
  readonly error: string | null;
  readonly conflict: { value: string; revision: string } | null;
  start(comment: BoardComment): void;
  setDraft(value: string): void;
  save(): void;
  cancel(): void;
  checkAgain(): void;
  keepMine(): void;
  useCurrent(): void;
}

export interface BoardCommentsModel {
  /** The signed-in user, to tell their own comments apart. */
  readonly userId: string | null;
  readonly composer: {
    readonly draft: string;
    setDraft(value: string): void;
    appendText(text: string): void;
    /** Post as a question (the issue's open question until answered). */
    readonly asQuestion: boolean;
    setAsQuestion(value: boolean): void;
    readonly error: string | null;
    submit(): void;
    readonly command: IdempotentCommand<{ body: string; intent: BoardCommentIntent }>;
  };
  readonly answer: QuestionAnswerModel;
  readonly edit: CommentEditModel;
  readonly redact: IdempotentCommand<BoardComment>;
  readonly redactError: string | null;
}

/**
 * Comments on one issue (docs/design/board-native-ui.md § Commands): the
 * composer keeps its draft until the comment is confirmed (a lost answer is
 * resent with the same key); editing your own comment follows the text
 * conflict rules; removal is irreversible and clears the body.
 */
export interface QuestionAnswerModel {
  readonly command: IdempotentCommand<string>;
  /** The question Mark answered was last sent for. */
  readonly questionId: string | null;
  /** A newer question that kept this one from being marked (409). */
  readonly newerQuestionId: string | null;
  /** The question last confirmed as no longer open (marked, or already
   *  answered by someone else). */
  readonly confirmedId: string | null;
  markAnswered(commentId: string): void;
  /** Loads the newer question if needed, then asks the view to focus it. */
  viewNewer(): void;
  /** True while View newer question is loading comment pages. */
  readonly viewingNewer: boolean;
  /** The newer question couldn't be loaded; the conflict stays shown. */
  readonly viewNewerError: string | null;
  /** A comment the view should focus, once per request. */
  readonly focusRequest: { readonly commentId: string; readonly nonce: number } | null;
  dismiss(): void;
}

export function useBoardComments(
  boardId: string,
  issueId: string,
  onChanged: () => void,
  applyIssue: (issue: BoardIssue) => void = () => {},
  revealComment: (commentId: string) => Promise<boolean> = async () => false,
): BoardCommentsModel {
  const identity = useWorkspaceIdentity();
  const boards = useBoardActions();
  const client = useQueryClient();
  /** A confirmed comment (an edit or a removal's tombstone) replaces the
   *  cached one at once, without waiting on the reread. */
  const writeComment = (comment: BoardComment) => {
    client.setQueryData<InfiniteData<BoardCommentPage>>([...boardIssueKey(identity, boardId, issueId), "comments"], (data) => data && ({
      ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((item) => (item.id === comment.id ? comment : item)) })),
    }));
  };
  const [draft, setDraft] = useState("");
  const [composerError, setComposerError] = useState<string | null>(null);
  const [asQuestion, setAsQuestion] = useState(false);
  const create = useIdempotentCommand(
    ({ body, intent }: { body: string; intent: BoardCommentIntent }, key: string) => boards.createComment(boardId, issueId, body, key, intent),
    () => {
      setDraft("");
      setAsQuestion(false);
      onChanged();
      // A question or a reply changes the issue's open question.
      onIssueChanged();
    },
    { onFailure: (error) => setComposerError(boardErrorMessage(error, "Your comment couldn't be posted.")) },
  );

  const [editing, setEditing] = useState<{ id: string; base: string } | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ value: string; revision: string } | null>(null);
  const update = useIdempotentCommand(
    ({ id, body, base }: { id: string; body: string; base: string }, key: string) => boards.editComment(boardId, issueId, id, body, base, key),
    (saved) => { writeComment(saved); setEditing(null); setConflict(null); onChanged(); },
    {
      onFailure: (error) => {
        const current = conflictFor(error, "body");
        if (current) setConflict({ value: String(current.value ?? ""), revision: current.revision });
        else setEditError(boardErrorMessage(error, "Your comment couldn't be saved."));
      },
    },
  );

  const issueKey = boardIssueKey(identity, boardId, issueId);
  /** The issue's open question changes with questions, replies, removals
   *  and Mark answered: read it again. */
  const onIssueChanged = () => { void client.invalidateQueries({ queryKey: issueKey, exact: true }); };
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [newerQuestionId, setNewerQuestionId] = useState<string | null>(null);
  const [confirmedId, setConfirmedId] = useState<string | null>(null);
  const [viewingNewer, setViewingNewer] = useState(false);
  const [viewNewerError, setViewNewerError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ commentId: string; nonce: number } | null>(null);
  const answer = useIdempotentCommand(
    (commentId: string, key: string) => boards.answerQuestion(boardId, issueId, commentId, key),
    (issue, commentId) => {
      applyIssue(issue);
      setConfirmedId(commentId);
      onChanged();
      // The open question isn't revisioned: a newer question posted while
      // this answer was in flight would be hidden by it. Read it again.
      onIssueChanged();
    },
    {
      onFailure: (error) => {
        // A newer question is open: nothing changed; offer to view it.
        if (error instanceof ApiError && error.code === "BOARD_QUESTION_CHANGED") {
          const conflict = error.conflict as { openQuestionCommentId?: unknown } | null;
          setNewerQuestionId(typeof conflict?.openQuestionCommentId === "string" ? conflict.openQuestionCommentId : null);
          onChanged();
          onIssueChanged();
        }
      },
    },
  );

  const [redactError, setRedactError] = useState<string | null>(null);
  const redact = useIdempotentCommand(
    (comment: BoardComment, key: string) => boards.redactComment(boardId, issueId, comment.id, comment.bodyRev, key),
    (tombstone, comment) => {
      writeComment(tombstone);
      // The body is gone: drop any draft of it too.
      if (editing?.id === comment.id) setEditing(null);
      setRedactError(null);
      onChanged();
      onIssueChanged();
    },
    { onFailure: (error) => { setRedactError(boardErrorMessage(error, "The comment couldn't be removed.")); onChanged(); } },
  );

  return {
    userId: identity.userId,
    composer: {
      draft,
      setDraft: (value) => { setComposerError(null); create.dismissError(); setDraft(value); },
      // A ready image's reference joins the draft as it is now.
      appendText: (text) => setDraft((current) => appendReference(current, text)),
      asQuestion,
      setAsQuestion: (value) => { create.dismissError(); setAsQuestion(value); },
      error: composerError,
      submit: () => {
        const invalid = commentBodyError(draft);
        if (invalid) { setComposerError(invalid); return; }
        setComposerError(null);
        create.submit({ body: draft, intent: asQuestion ? "question" : "comment" });
      },
      command: create,
    },
    edit: {
      commentId: editing?.id ?? null,
      draft: editDraft,
      status: update.status,
      error: editError,
      conflict,
      // An edit whose answer isn't definite yet keeps its draft and its key:
      // no other edit starts and Cancel waits until it is resolved.
      canStart: !update.busy,
      start: (comment) => {
        if (update.busy) return;
        update.reset();
        setEditing({ id: comment.id, base: comment.bodyRev });
        setEditDraft(comment.body ?? "");
        setConflict(null);
        setEditError(null);
      },
      setDraft: (value) => { setEditError(null); setEditDraft(value); },
      save: () => {
        if (!editing || update.busy || conflict) return;
        const invalid = commentBodyError(editDraft);
        if (invalid) { setEditError(invalid); return; }
        update.submit({ id: editing.id, body: editDraft, base: editing.base });
      },
      cancel: () => { if (update.busy) return; update.reset(); setEditing(null); setConflict(null); setEditError(null); },
      checkAgain: update.checkAgain,
      keepMine: () => { if (editing && conflict) { setEditing({ id: editing.id, base: conflict.revision }); setConflict(null); } },
      useCurrent: () => { if (conflict) { setEditDraft(conflict.value); setConflict(null); setEditing(null); onChanged(); } },
    },
    redact,
    redactError,
    answer: {
      command: answer,
      questionId: answeringId,
      newerQuestionId,
      confirmedId,
      markAnswered: (commentId) => {
        if (answer.busy) return;
        answer.reset();
        setAnsweringId(commentId);
        setNewerQuestionId(null);
        setConfirmedId(null);
        setViewNewerError(null);
        answer.submit(commentId);
      },
      viewNewer: () => {
        const target = newerQuestionId;
        if (!target || viewingNewer) return;
        setViewingNewer(true);
        setViewNewerError(null);
        void revealComment(target).then((found) => {
          setViewingNewer(false);
          if (!found) { setViewNewerError("The newer question couldn't be loaded. Try again."); return; }
          answer.reset();
          setNewerQuestionId(null);
          setFocusRequest((current) => ({ commentId: target, nonce: (current?.nonce ?? 0) + 1 }));
        });
      },
      viewingNewer,
      viewNewerError,
      focusRequest,
      dismiss: () => { answer.reset(); setNewerQuestionId(null); setConfirmedId(null); setViewNewerError(null); },
    },
  };
}
