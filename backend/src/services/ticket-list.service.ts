import { BOARD_PAGE_DEFAULT, BOARD_SEARCH_MAX, BOARD_STATES_MAX } from "@filestor/shared/boards";
import { TICKET_PAGE_MAX, type TicketQuery } from "@filestor/shared/issues";
import { compareTicketPaths, type TicketPath } from "@filestor/shared/ticket-tree";
import { BOARD_ROLE_POLICY } from "./board-access.service";
import { decodeCursor, encodeCursor, filterDigest } from "./board-cursor";
import { IssueError } from "./issue-errors";
import type { RequestContext } from "./request-context";
import type { TicketFileService } from "./ticket-file.service";
import { TicketIdentityService } from "./ticket-identity.service";
import type { TicketBacklinkService } from "./ticket-backlink.service";
import type { TicketSummary } from "./ticket-ports";

interface Node {
  row: TicketSummary;
  identity: TicketPath;
  stateName: string;
  assigneeEffective: boolean;
  assigneeName: string | null;
  progress: { total: number; done: number; canceled: number };
  context: boolean;
  hasChildren: boolean;
  depth: number;
}

function keyOrder(a: Node, b: Node) {
  return compareTicketPaths(a.identity, b.identity);
}

function recentFirst(a: Node, b: Node) {
  return a.row.updatedAt === b.row.updatedAt ? keyOrder(a, b) : a.row.updatedAt > b.row.updatedAt ? -1 : 1;
}

// Context ancestors participate in the same sibling order as matches.
// The identity index has already checked the depth bound and parent chains.
function recentTree(visible: Set<Node>, parentId: string | null) {
  const children = new Map<string | null, Node[]>();
  for (const node of visible) {
    const parent = node.identity.parentId;
    const siblings = children.get(parent);
    if (siblings) siblings.push(node);
    else children.set(parent, [node]);
  }
  const ordered: Node[] = [];
  function visit(parent: string | null) {
    for (const node of children.get(parent)?.sort(recentFirst) ?? []) {
      ordered.push(node);
      visit(node.identity.id);
    }
  }
  visit(parentId);
  return ordered;
}

function nextPage(items: Node[], limit: number, digest: string, cursor?: string) {
  let start = 0;
  if (cursor) {
    let anchor;
    try { anchor = decodeCursor(cursor, digest, 2); } catch { throw new IssueError("TICKET_CURSOR"); }
    const index = items.findIndex(({ identity }) => identity.id === anchor?.[0] && identity.key === anchor[1]);
    if (index === -1) throw new IssueError("TICKET_CURSOR");
    start = index + 1;
  }
  const page = items.slice(start, start + limit);
  const last = page.at(-1)?.identity;
  return {
    page,
    nextCursor: last && start + limit < items.length ? encodeCursor([last.id, last.key], digest) : null,
  };
}

export class TicketListService {
  constructor(private readonly files: TicketFileService, private readonly backlinks: Pick<TicketBacklinkService, "counts">) {}

  async list(ctx: RequestContext, databaseId: string, input: TicketQuery, signal: AbortSignal) {
    if (input.boardCounts && ctx.principal?.kind === "apiToken" && !ctx.principal.scopes.includes("boards:read")) {
      throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
    }
    const { mode = "tree", parentId = null, limit = BOARD_PAGE_DEFAULT, archived = false, closed = false, assignee, cursor } = input;
    const search = input.search?.trim().toLowerCase() ?? "";
    const stateIds = [...new Set(input.stateIds ?? [])].sort();
    if ((mode === "children" && !parentId) || (mode === "roots" && parentId) || !Number.isInteger(limit) ||
        limit < 1 || limit > TICKET_PAGE_MAX || search.length > BOARD_SEARCH_MAX || stateIds.length > BOARD_STATES_MAX) {
      throw new IssueError("TICKET_INPUT");
    }
    const digest = filterDigest({ org: ctx.organizationId, user: ctx.user.id, databaseId, mode, parentId, archived, closed, assignee, search, stateIds });
    const { database, ...page } = await this.files.read(ctx, databaseId, async (file, access) => {
      const index = new TicketIdentityService(file.identities, access.database.key).index();
      const states = new Map(file.tickets.states().map((state) => [state.id, state.name]));
      const members = await this.files.members.members(ctx.organizationId, BOARD_ROLE_POLICY);
      const myself = assignee === "me" ? await this.files.members.findMemberId(ctx.organizationId, ctx.user.id) : null;
      const nodes = new Map<string, Node>();
      const parent = parentId ? index.byId.get(parentId) : null;
      if (parentId && !parent) throw new IssueError("TICKET_NOT_FOUND");
      // Compute direct progress over the entire snapshot before applying any
      // view filter. A closed grandchild never counts toward its grandparent.
      for (const row of file.tickets.summaries()) {
        const identity = index.byId.get(row.id);
        const stateName = states.get(row.stateId);
        if (!identity || !stateName) throw new IssueError("ISSUE_DATABASE_STORAGE_CORRUPT");
        const member = row.assigneeMemberId ? members.get(row.assigneeMemberId) : null;
        nodes.set(row.id, {
          row, identity, stateName, assigneeName: member?.name ?? null, assigneeEffective: !!member?.writeCapable,
          context: true, hasChildren: false, depth: identity.path.length - 1 - (parent?.path.length ?? 0),
          progress: { total: 0, done: 0, canceled: 0 },
        });
      }
      if (nodes.size !== index.byId.size) throw new IssueError("ISSUE_DATABASE_STORAGE_CORRUPT");
      const matches: Node[] = [];
      const visible = new Set<Node>();
      const ancestors = (item: Node, visit: (row: Node) => void) => {
        let id = item.identity.parentId;
        while (id && id !== parentId) {
          const ancestor = nodes.get(id)!;
          visit(ancestor);
          id = ancestor.identity.parentId;
        }
      };
      for (const node of nodes.values()) {
        const { row, identity, assigneeEffective } = node;
        if (identity.parentId && !row.archivedAt) {
          const progress = nodes.get(identity.parentId)!.progress;
          progress.total++;
          if (row.state === "done" || row.state === "canceled") progress[row.state]++;
        }
        if (parent && (node.depth < 0 || !identity.key.startsWith(parent.key + "."))) continue;
        if (!archived && row.archivedAt) continue;
        if (closed && row.state !== "done" && row.state !== "canceled") continue;
        if (stateIds.length && !stateIds.includes(row.stateId)) continue;
        if (assignee === "unassigned" && assigneeEffective) continue;
        if (assignee && assignee !== "unassigned" && (!assigneeEffective || row.assigneeMemberId !== (assignee === "me" ? myself : assignee))) continue;
        if (search && !row.title.toLowerCase().includes(search) && !identity.key.toLowerCase().includes(search)) continue;
        matches.push(node);
        visible.add(node);
        node.context = false;
        ancestors(node, (ancestor) => {
          ancestor.hasChildren = true;
          visible.add(ancestor);
        });
      }
      const branches = mode === "roots" || mode === "children";
      const updated = input.sort === "updated";
      const ordered = mode === "flat" ? matches.sort(updated ? recentFirst : keyOrder)
        : updated ? recentTree(visible, parentId) : [...visible].sort(keyOrder);
      const candidates = ordered.filter((item) => branches ? item.identity.parentId === parentId : !item.context);
      // A move across a page boundary could otherwise skip or repeat matches.
      const orderDigest = updated ? filterDigest({ digest, sort: input.sort, ids: candidates.map(node => node.identity.id) }) : digest;
      const { page, nextCursor } = nextPage(candidates, limit, orderDigest, cursor);
      const items = new Set(page);
      if (mode === "tree") {
        const primary = new Set(page);
        for (const node of page) ancestors(node, (ancestor) => {
          if (!primary.has(ancestor)) ancestor.context = true;
          items.add(ancestor);
        });
      }
      return { database: access.database, items: ordered.filter(item => items.has(item)), matches: matches.length, nextCursor };
    });
    if (!input.boardCounts) return page;
    const ids = page.items.filter(item => !item.row.archivedAt).map(item => item.row.id);
    const counts = await this.backlinks.counts(ctx, database, ids, signal);
    return {
      ...page,
      items: page.items.map(item => ({
        ...item, boardIssueCount: item.row.archivedAt ? 0 : counts ? counts.get(item.row.id) ?? 0 : null,
      })),
    };
  }
}
