/** Board's browser routes (docs/design/board-native-ui.md § Navigation). */
export const BOARD_DIRECTORY_PATH = "/board";

export function boardDirectoryHref(rootId?: string, archived = false): string {
  const params = new URLSearchParams();
  if (rootId) params.set("root", rootId);
  if (archived) params.set("archived", "1");
  return params.size ? `${BOARD_DIRECTORY_PATH}?${params}` : BOARD_DIRECTORY_PATH;
}

export function boardHref(boardId: string, search = ""): string {
  return `${BOARD_DIRECTORY_PATH}/${encodeURIComponent(boardId)}${search}`;
}

/** The board a pathname shows, or null outside one. */
export function boardIdFromPath(pathname: string | null): string | null {
  const match = pathname?.match(/^\/board\/([^/]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/** An issue's own page. `back` is the board's query (filters and layout)
 *  the issue was opened from, so Back returns to that view. */
export function issueHref(boardId: string, issueId: string, back = ""): string {
  const search = back.startsWith("?") && back.length > 1 ? `?back=${encodeURIComponent(back)}` : "";
  return `${boardHref(boardId)}/issues/${encodeURIComponent(issueId)}${search}`;
}

/** The board view an issue page returns to: its saved query, or none. */
export function backToBoardHref(boardId: string, back: string | null): string {
  return boardHref(boardId, back && back.startsWith("?") && !back.includes("#") ? back : "");
}
