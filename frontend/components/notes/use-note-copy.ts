"use client";

import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Board, BoardStateCode } from "@filestor/shared/boards";
import type { NoteCopyPreview, NoteCopyRequest, NoteCopyResult } from "@filestor/shared/board-note-copy";
import { ApiError } from "@/lib/api-error";
import { useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardQueryPrefix } from "@/components/board/board-query-keys";
import { useIdempotentCommand, type IdempotentCommand } from "@/components/board/use-idempotent-command";

/** Board directory pages read for the destination picker (50 each). */
const BOARD_PAGES = 20;

/** Why a preview or copy was refused, as the dialog explains it
 *  (docs/design/board-legacy-notes.md; Canvas: Copy from Notes › NoteCopy). */
export type NoteCopyRefusal =
  | "changed" | "too_large" | "unavailable" | "not_board" | "not_found" | "limit" | "forbidden" | "other";

export function noteCopyRefusal(error: unknown): NoteCopyRefusal {
  if (!(error instanceof ApiError)) return "other";
  switch (error.code) {
    case "BOARD_SOURCE_CHANGED": return "changed";
    case "BOARD_SOURCE_LIMIT": return "too_large";
    case "BOARD_SOURCE_UNAVAILABLE": return "unavailable";
    case "BOARD_SOURCE_NOT_BOARD": return "not_board";
    case "BOARD_SOURCE_NOT_FOUND": case "BOARD_NOT_FOUND": return "not_found";
    case "BOARD_LIMIT": return "limit";
    case "BOARD_FORBIDDEN": case "BOARD_ARCHIVED": return "forbidden";
    default: return error.status === 403 ? "forbidden" : "other";
  }
}

export interface CopySubmission {
  boardId: string;
  request: NoteCopyRequest;
}

export interface NoteCopyMappingDraft {
  unchecked: BoardStateCode;
  checked: BoardStateCode;
}

export interface NoteCopyModel {
  status: "loading" | "ready" | "error";
  preview: NoteCopyPreview | null;
  previewRefusal: NoteCopyRefusal | null;
  refreshPreview(): void;
  /** Boards the user can add issues to, by name. */
  boards: readonly Board[];
  boardsLoading: boolean;
  /** The destination list couldn't be read (not the same as none). */
  boardsFailed: boolean;
  retryBoards(): void;
  /** A board created from this dialog becomes the destination at once. */
  adoptBoard(board: Board): void;
  targetBoardId: string | null;
  setTargetBoardId(id: string): void;
  mappings: readonly NoteCopyMappingDraft[];
  setMapping(column: number, which: "unchecked" | "checked", state: BoardStateCode): void;
  /** Card indexes to copy (all by default) and their reviewed titles. */
  selected: ReadonlySet<number>;
  toggleCard(index: number): void;
  titles: readonly string[];
  setTitle(index: number, title: string): void;
  acknowledged: boolean;
  setAcknowledged(value: boolean): void;
  /** What the copy would create, and whether it can be submitted now. */
  selectedCount: number;
  canCopy: boolean;
  copy: IdempotentCommand<CopySubmission>;
  /** Submits the reviewed copy as it is now: destination and request are
   *  fixed for this submission and every resend of it. */
  submitCopy(): void;
  copyRefusal: NoteCopyRefusal | null;
  /** The last successful copy in this dialog, and its board. */
  copied: { result: NoteCopyResult; board: Board | null } | null;
  /** After a copy, another one needs an explicit confirmation. */
  confirmAgain: boolean;
  setConfirmAgain(value: boolean): void;
}

/**
 * Copy into Board for one Kanban note (docs/design/board-legacy-notes.md,
 * L1c): the preview read of the note, the destination boards, the reviewed
 * mappings, cards and titles, and the copy command with its idempotency
 * key. A changed note invalidates the review: the copy is refused and the
 * preview is read again. The note itself is never changed.
 */
export function useNoteCopy(rootId: string, path: string): NoteCopyModel {
  const identity = useWorkspaceIdentity();
  const boardsApi = useBoardActions();
  const client = useQueryClient();
  const [refresh, setRefresh] = useState(0);
  const [targetBoardId, setTargetBoardIdState] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ digest: string; mappings: NoteCopyMappingDraft[]; selected: Set<number>; titles: string[] } | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [copied, setCopied] = useState<NoteCopyModel["copied"]>(null);
  const [confirmAgain, setConfirmAgain] = useState(false);
  const enabled = identity.userId !== null && identity.role !== null;

  const previewQuery = useQuery({
    queryKey: [...boardQueryPrefix(identity), "note-copy", rootId, path, refresh],
    queryFn: ({ signal }) => boardsApi.noteCopyPreview({ sourceRootId: rootId, sourcePath: path }, signal),
    enabled,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const preview = previewQuery.data ?? null;

  const boardsQuery = useQuery({
    queryKey: [...boardQueryPrefix(identity), "note-copy-targets"],
    queryFn: async ({ signal }) => {
      const boards: Board[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < BOARD_PAGES; page++) {
        const result = await boardsApi.list({ cursor }, signal);
        boards.push(...result.items);
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      return boards.filter((board) => board.capabilities.write && board.archivedAt === null).sort((a, b) => a.name.localeCompare(b.name));
    },
    enabled,
    staleTime: 30_000,
  });
  const [adopted, setAdopted] = useState<Board[]>([]);
  const boards = useMemo(() => {
    const listed = boardsQuery.data ?? [];
    const extra = adopted.filter((board) => !listed.some((item) => item.id === board.id));
    return [...listed, ...extra].sort((a, b) => a.name.localeCompare(b.name));
  }, [adopted, boardsQuery.data]);

  // The review belongs to the preview it was made from: a new digest starts
  // a fresh one (suggested mappings, every card, proposed titles).
  const review = preview && (!draft || draft.digest !== preview.source.digest)
    ? {
      digest: preview.source.digest,
      mappings: preview.columns.map((column) => ({ ...column.suggested })),
      selected: new Set(preview.cards.map((card) => card.index)),
      titles: preview.cards.map((card) => card.proposedTitle),
    }
    : draft;
  const update = (apply: (current: NonNullable<typeof review>) => NonNullable<typeof review>) => {
    if (review) setDraft(apply(review));
  };

  const target = targetBoardId ?? (boards.length === 1 ? boards[0]!.id : null);
  const selectedCount = review?.selected.size ?? 0;
  const titlesValid = review ? [...review.selected].every((index) => {
    const position = preview?.cards.findIndex((card) => card.index === index) ?? -1;
    const title = position >= 0 ? review.titles[position]!.trim() : "";
    return title !== "" && title.length <= 1024;
  }) : false;

  // The input is the snapshot: a resend after a lost answer reuses it with
  // the same key, whatever the board list or the draft became since.
  const copy = useIdempotentCommand(
    ({ boardId, request }: CopySubmission, key: string) => boardsApi.noteCopy(boardId, request, key),
    (result, { boardId }) => {
      setCopied({ result, board: boards.find((board) => board.id === boardId) ?? null });
      setConfirmAgain(false);
      // The target's issues and counts changed; the preview itself did not.
      void client.invalidateQueries({ queryKey: boardQueryPrefix(identity), predicate: (query) => !query.queryKey.includes("note-copy") });
    },
  );
  const copyRefusal = copy.status === "failed" ? noteCopyRefusal(copy.error) : null;

  const refreshPreview = useCallback(() => {
    copy.reset();
    setAcknowledged(false);
    setRefresh((n) => n + 1);
  }, [copy]);

  return {
    status: previewQuery.isError ? "error" : preview ? "ready" : "loading",
    preview,
    previewRefusal: previewQuery.isError ? noteCopyRefusal(previewQuery.error) : null,
    refreshPreview,
    boards,
    boardsLoading: boardsQuery.isPending,
    boardsFailed: boardsQuery.isError && boards.length === 0,
    retryBoards: () => { void boardsQuery.refetch(); },
    adoptBoard: (board) => {
      setAdopted((current) => [...current, board]);
      copy.dismissError();
      setTargetBoardIdState(board.id);
      void client.invalidateQueries({ queryKey: [...boardQueryPrefix(identity), "note-copy-targets"] });
    },
    targetBoardId: target,
    setTargetBoardId: (id) => { copy.dismissError(); setTargetBoardIdState(id); },
    mappings: review?.mappings ?? [],
    setMapping: (column, which, state) => update((current) => ({
      ...current, mappings: current.mappings.map((mapping, index) => (index === column ? { ...mapping, [which]: state } : mapping)),
    })),
    selected: review?.selected ?? new Set(),
    toggleCard: (index) => update((current) => {
      const selected = new Set(current.selected);
      if (selected.has(index)) selected.delete(index); else selected.add(index);
      return { ...current, selected };
    }),
    titles: review?.titles ?? [],
    setTitle: (index, title) => update((current) => ({ ...current, titles: current.titles.map((value, i) => (i === index ? title : value)) })),
    acknowledged,
    setAcknowledged,
    selectedCount,
    canCopy: Boolean(preview && target && selectedCount > 0 && titlesValid && !copy.busy
      && (preview.lossReport.length === 0 || acknowledged) && (!copied || confirmAgain)),
    copy,
    submitCopy: () => {
      if (!preview || !review || !target) return;
      copy.submit({
        boardId: target,
        request: {
          sourceRootId: preview.source.rootId,
          sourcePath: preview.source.path,
          sourceDigest: preview.source.digest,
          lossReportDigest: preview.lossReportDigest,
          mappings: review.mappings.map((mapping, column) => ({ column, ...mapping })),
          cards: preview.cards
            .map((card, position) => ({ index: card.index, title: review.titles[position]!.trim() }))
            .filter((card) => review.selected.has(card.index)),
        },
      });
    },
    copyRefusal,
    copied,
    confirmAgain,
    setConfirmAgain,
  };
}
