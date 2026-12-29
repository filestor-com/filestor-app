"use client";

import { useParams } from "next/navigation";
import { BoardListPage } from "@/components/board/board-list-page";

/** One board (docs/design/board-native-ui.md § Navigation). Keyed by the
 *  board, so another board starts with fresh local state. */
export default function BoardPage() {
  const { boardId } = useParams<{ boardId: string }>();
  return <BoardListPage key={boardId} boardId={boardId} />;
}
