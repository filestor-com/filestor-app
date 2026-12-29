// Board access policy (docs/design/board-m1-domain.md § Access and billing
// matrix). Editors and managers read every board; viewers read open boards
// and restricted boards granted to one of their groups. Unknown roles fail
// closed. Readability is re-resolved on every request from live membership.
import type { BoardCapabilities } from "@filestor/shared/boards";
import { BoardError } from "./board-errors";
import type { BoardReadRepository, BoardReadScope, BoardRecord, BoardRolePolicy } from "./board-ports";
import type { RequestContext } from "./request-context";

export type BoardRoleTier = "viewer" | "editor" | "manager";

const KNOWN_ROLES = ["viewer", "editor", "admin", "owner"] as const;
const WRITE_ROLES = ["editor", "admin", "owner"] as const;

/** The role sets the repository applies for effective assignees and the
 *  assignee picker: live editors, admins and owners only. */
export const BOARD_ROLE_POLICY: BoardRolePolicy = { knownRoles: KNOWN_ROLES, writeRoles: WRITE_ROLES };

/** Every comma-separated constituent must be recognized; the strongest wins. */
export function boardRoleTier(role: string | null | undefined): BoardRoleTier | null {
  if (!role) return null;
  const parts = role.split(",");
  if (!parts.every((part) => (KNOWN_ROLES as readonly string[]).includes(part))) return null;
  if (parts.some((part) => part === "admin" || part === "owner")) return "manager";
  if (parts.includes("editor")) return "editor";
  return "viewer";
}

export interface BoardActor {
  organizationId: string;
  userId: string;
  tier: BoardRoleTier;
  scope: BoardReadScope;
}

export interface ReadableBoard {
  board: BoardRecord;
  actor: BoardActor;
  capabilities: BoardCapabilities;
}

export class BoardAccessService {
  /** `uploadsEnabled`: the jobs runtime that cleans up images is enabled
   *  (docs/design/board-assets.md). A board keeps its images in its own
   *  root (S1k-3b; every board since S1l-4a). */
  constructor(private readonly reads: BoardReadRepository, private readonly uploadsEnabled = false) {}

  /** Whether image uploads are available on this board (every board keeps
   *  its images in its root). */
  uploadsEnabledFor(_board: Pick<BoardRecord, "rootId">): boolean {
    return this.uploadsEnabled;
  }

  actor(ctx: RequestContext): BoardActor {
    const tier = boardRoleTier(ctx.member.role);
    if (!tier) throw new BoardError("BOARD_FORBIDDEN");
    const scope: BoardReadScope = tier === "viewer" ? { kind: "viewer", userId: ctx.user.id } : { kind: "all" };
    return { organizationId: ctx.organizationId, userId: ctx.user.id, tier, scope };
  }

  capabilities(actor: BoardActor, board: BoardRecord): BoardCapabilities {
    const writable = actor.tier !== "viewer" && board.archivedAt === null;
    return { read: true, write: writable, manage: actor.tier === "manager", uploads: writable && this.uploadsEnabledFor(board) };
  }

  /** The board if the caller may read it; unknown and unreadable boards are
   *  the same 404 so restricted boards are never disclosed. */
  async readableBoard(ctx: RequestContext, boardId: string): Promise<ReadableBoard> {
    const actor = this.actor(ctx);
    const board = await this.reads.findBoard(actor.organizationId, boardId, actor.scope);
    if (!board) throw new BoardError("BOARD_NOT_FOUND");
    return { board, actor, capabilities: this.capabilities(actor, board) };
  }
}

/** The actor's live tier, read inside a mutation's transaction after its
 *  board (or organization) lock (docs/design/board-m1-domain.md: live
 *  membership and authority are rechecked under the use-case transaction).
 *  No membership or an unknown role refuses. */
export async function liveBoardTier(receipts: { findMemberRole(organizationId: string, userId: string): Promise<string | null> }, ctx: RequestContext): Promise<BoardRoleTier> {
  const tier = boardRoleTier(await receipts.findMemberRole(ctx.organizationId, ctx.user.id));
  if (!tier) throw new BoardError("BOARD_FORBIDDEN");
  return tier;
}
