// Maps a note's location to its document kind. Boards, drawings, and event
// calendars are just markdown notes that live, respectively, directly under
// `Boards/`, `Drawings/`, and `Calendar/` (one level deep) — the same cheap,
// content-free convention the rest of the workspace uses. Everything else
// (including notes nested deeper inside those folders) is a plain note. Kept
// dependency-free so it's trivial to unit-test and usable from both the
// store-facing workspace and the views.
import type { NoteKind } from "./types";

export const BOARD_FOLDER = "Boards";
export const DRAWING_FOLDER = "Drawings";
export const CALENDAR_FOLDER = "Calendar";

/** A note's {@link NoteKind} from its root-relative path. */
export function noteKindForRelPath(relPath: string): NoteKind {
  const slash = relPath.indexOf("/");
  if (slash === -1) return "note"; // top-level note
  if (relPath.slice(slash + 1).includes("/")) return "note"; // nested deeper
  const top = relPath.slice(0, slash);
  if (top === BOARD_FOLDER) return "board";
  if (top === DRAWING_FOLDER) return "drawing";
  if (top === CALENDAR_FOLDER) return "calendar";
  return "note";
}

/** {@link noteKindForRelPath} for a full storage path given its vault root
 *  (e.g. `r2://bucket`). Returns "note" when the root is unknown or the path
 *  falls outside it. */
export function noteKindForPath(path: string, rootPath: string | null): NoteKind {
  if (!rootPath) return "note";
  const prefix = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
  if (!path.startsWith(prefix)) return "note";
  return noteKindForRelPath(path.slice(prefix.length));
}
