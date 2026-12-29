// Ports for Copy into Board from a legacy Markdown board note
// (docs/design/board-legacy-notes.md § Copy contract).
import type { RequestContext } from "./request-context";

export type BoardNoteSourceRead =
  | {
    kind: "ok";
    /** The canonical locator the copy input must repeat. */
    rootId: string;
    path: string;
    bytes: Uint8Array;
    readMode: "open" | "restricted";
    /** Groups whose grants cover the note (restricted roots only). */
    coveringGroupIds: string[];
  }
  /** Over the byte limit: nothing past the limit was read. */
  | { kind: "too_large" }
  /** Unknown, unreadable, foreign, or a path under a different root. */
  | { kind: "not_found" }
  /** Storage could not answer in time (an offline agent, a deadline). */
  | { kind: "unavailable" };

/** Reads one note through the member's authorized file access, in the
 *  active workspace, by root ID and root-relative path. */
export interface BoardNoteSource {
  read(ctx: RequestContext, rootId: string, relativePath: string, maxBytes: number, signal: AbortSignal): Promise<BoardNoteSourceRead>;
}
