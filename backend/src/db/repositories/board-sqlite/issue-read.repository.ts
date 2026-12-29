// Issue reads over one board's SQLite database (S1f-2,
// docs/design/board-storage-sqlite-r2.md section 15.4): listIssues, findIssue
// and workSummary of the BoardReadRepository port. The catalog reads
// (boards, groups, members, audience) stay on the Postgres adapter.
//
// Filtering, sorting and keyset pagination run in SQLite. Postgres facts the
// file cannot answer arrive as parameters: the workspace's members (names
// and write rights), users' names and the board's GitHub bindings. An
// assignee who is no longer a member reads as unassigned with the assignee
// revision one higher (section 15.6); the write path stores that cleanup.
// The open question comes from the file's comments (S1g). An issue an import
// left (S1j-1) is a regular issue since board schema v12
// (docs/design/board-github-imports-removed.md, PR 5a).
// An issue's state ID (schema v13, docs/design/board-custom-states.md) reads
// as its category code in a file no write has upgraded yet.
// Linked pull requests (S1j-2) roll up per issue; one whose own binding lost
// access (G3d), or that Postgres no longer knows, is withheld and counted as
// unavailable.
import type { Database } from "bun:sqlite";
import type { BoardDatabase } from "../../../services/board-store-ports";
import type {
  BoardIssueFilterQuery, BoardIssueListQuery, BoardIssueReadRecord, BoardPriority, BoardRolePolicy,
  BoardStateCode, BoardWorkSummaryRecord,
} from "../../../services/board-ports";
import type { BoardPrRollupFilter } from "@filestor/shared/boards";
import { toWork } from "../board-work-columns";
import { isLive, visibleBinding, visibleBindingsParam, type BoardGitHubBindingFact, type BoardGitHubFacts } from "./github-facts";
import { stateIdColumn } from "./state.repository";

type Row = Record<string, unknown>;
type Param = string | number | bigint | null;

/** A workspace member as the read needs it. */
export interface BoardMemberFact {
  name: string | null;
  writeCapable: boolean;
}

/** Postgres facts the board file cannot answer. */
export interface BoardIssueReadFacts extends BoardGitHubFacts {
  /** Every member of the workspace, with whether its role is write-capable under `roles`. */
  members(organizationId: string, roles: BoardRolePolicy): Promise<ReadonlyMap<string, BoardMemberFact>>;
  /** As BoardUserFacts.userNames: the workspace's current members only. */
  userNames(organizationId: string, userIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** The members and bindings a work summary needs, read under a short
   *  statement timeout (MED-1037); null when that timed out, so a locked
   *  catalog fails the summary's groups instead of holding the request. */
  summaryFacts(organizationId: string, boardId: string, roles: BoardRolePolicy):
    Promise<{ members: ReadonlyMap<string, BoardMemberFact>; bindings: ReadonlyMap<string, BoardGitHubBindingFact> } | null>;
}

/** SQL: the issue has a linked pull request matching `condition` (on `p`)
 *  whose own binding may be shown. One parameter, `visibleBindingsParam`. */
const linkedPr = (condition: string) => `EXISTS (SELECT 1 FROM board_pr_link l JOIN board_pr p ON p.id = l.pr_id
  WHERE l.issue_id = board_issue.id AND p.binding_id IN (SELECT value FROM json_each(?)) AND ${condition})`;
const PR_OPEN = "p.state IN ('open', 'draft')";
const PR_FAILING = "p.state IN ('open', 'draft') AND p.checks_rollup = 'failing'";

/** Section 5.3's `prRollup` definitions, with their parameters. */
function prRollupFilter(value: BoardPrRollupFilter, visible: string): { sql: string; params: string[] } {
  switch (value) {
    case "open": return { sql: linkedPr(PR_OPEN), params: [visible] };
    case "failing": return { sql: linkedPr(PR_FAILING), params: [visible] };
    case "awaiting_review": return { sql: linkedPr("p.state = 'open' AND p.pending_requests > 0 AND p.approvals = 0"), params: [visible] };
    // Only an imported copy still open on GitHub matched: imports were
    // removed (docs/design/board-github-imports-removed.md, PR 5a), so none does.
    case "merged_open_issue": return { sql: "0", params: [] };
    default: throw new Error(`Unknown pull request filter: ${value satisfies never}`);
  }
}

type PrSummary = NonNullable<BoardIssueReadRecord["pullRequests"]>;
type PrRow = { state: string; checks_rollup: string; pending_requests: bigint; approvals: bigint; binding_id: string };

/** The read's columns; `stateId` is the SQL for the issue's state ID. */
const columns = (stateId: string) => `board_issue.id, number, title, description, state, ${stateId} AS state_id, priority, assignee_member_id, due_date, rank,
  title_rev, description_rev, state_rev, priority_rev, assignee_rev, due_date_rev, order_rev, archive_rev,
  archived_at, board_issue.created_at, board_issue.updated_at, state_changed_at, last_work_at, last_work_user_id, last_work_origin,
  last_work_client, open_question_comment_id,
  (SELECT author_user_id FROM board_comment WHERE board_comment.id = open_question_comment_id) AS open_question_author_id,
  (SELECT created_at FROM board_comment WHERE board_comment.id = open_question_comment_id) AS open_question_created_at`;

const big = (v: unknown): bigint => BigInt(v as number | bigint | string);

/** plainto_tsquery('simple') semantics: the text splits into words at
 *  anything that is not a letter or digit, and every word must appear. Each
 *  word is an FTS5 string, so user text is never FTS5 syntax. */
export function ftsQuery(text: string): string | null {
  const tokens = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((t) => `"${t.replaceAll('"', '""')}"`);
  return tokens.length > 0 ? tokens.join(" ") : null;
}

export class SqliteBoardIssueReadRepository {
  private readonly db: Database;
  /** SQL for an issue's state ID, in this file's schema version. */
  private readonly stateId: string;

  /** Every issue, archived included (the board issue limit). */
  countIssues(): number {
    return Number((this.db.query("SELECT count(*) AS n FROM board_issue").get() as { n: bigint }).n);
  }

  constructor(
    db: BoardDatabase,
    private readonly scope: { organizationId: string; boardId: string },
    private readonly facts: BoardIssueReadFacts,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.db = db as unknown as Database;
    this.stateId = stateIdColumn(this.db);
  }

  private check(organizationId: string, boardId: string): void {
    if (organizationId !== this.scope.organizationId || boardId !== this.scope.boardId) {
      throw new Error("Board database opened for another board");
    }
  }

  /** WHERE clauses for the filters shared by the list and the summary. */
  private filters(query: BoardIssueFilterQuery, writeCapable: readonly string[]): { where: string[]; params: Param[] } {
    const where: string[] = [];
    const params: Param[] = [];
    if (!query.includeArchived) where.push("archived_at IS NULL");
    if (query.states) {
      where.push(`state IN (SELECT value FROM json_each(?))`);
      params.push(JSON.stringify(query.states));
    }
    if (query.stateIds) {
      where.push(`${this.stateId} IN (SELECT value FROM json_each(?))`);
      params.push(JSON.stringify(query.stateIds));
    }
    if (query.priorities) {
      where.push(`priority IN (SELECT value FROM json_each(?))`);
      params.push(JSON.stringify(query.priorities));
    }
    // The effective assignee: stored and still write-capable.
    const effective = "(assignee_member_id IS NOT NULL AND assignee_member_id IN (SELECT value FROM json_each(?)))";
    if (query.assignee?.kind === "member") {
      where.push(`assignee_member_id = ? AND ${effective}`);
      params.push(query.assignee.memberId, JSON.stringify(writeCapable));
    }
    if (query.assignee?.kind === "unassigned") {
      where.push(`NOT ${effective}`);
      params.push(JSON.stringify(writeCapable));
    }
    if (query.search) {
      const s = query.search;
      const fts = ftsQuery(s.text);
      const text = [
        ...(fts ? ["rowid IN (SELECT rowid FROM board_issue_fts WHERE board_issue_fts MATCH ?)"] : []),
        "lower(title) LIKE lower(?) ESCAPE '!'",
      ];
      where.push(`(${s.number === null ? "0" : "number = ?"} OR ${text.join(" OR ")})`);
      if (s.number !== null) params.push(s.number);
      if (fts) params.push(fts);
      params.push(s.likePattern);
    }
    if (query.closedSince !== null) {
      where.push("state IN ('done', 'canceled') AND state_changed_at >= ?");
      params.push(`${query.closedSince}T00:00:00.000Z`);
    }
    return { where, params };
  }

  private toIssue(r: Row, members: ReadonlyMap<string, BoardMemberFact>, users: ReadonlyMap<string, string>,
    bindings: ReadonlyMap<string, BoardGitHubBindingFact>, prs: ReadonlyMap<string, PrRow[]>): BoardIssueReadRecord {
    const stored = (r.assignee_member_id as string | null) ?? null;
    const member = stored === null ? undefined : members.get(stored);
    // A member who left: unassigned, one revision higher (section 15.6).
    const departed = stored !== null && member === undefined;
    // The rollup of the issue's linked pull requests, while the board links a
    // repository's pull requests (PRLINK L2): every link of the board is
    // read, so it is complete.
    const linksPullRequests = [...bindings.values()].some((b) => b.mode === "pull_requests" && isLive(b));
    const pullRequests: PrSummary | null = !linksPullRequests ? null : (() => {
      const shown = (prs.get(r.id as string) ?? []).filter((p) => visibleBinding(bindings, p.binding_id));
      const count = (test: (p: PrRow) => boolean) => shown.filter(test).length;
      return {
        total: shown.length, open: count((p) => p.state === "open"), draft: count((p) => p.state === "draft"),
        merged: count((p) => p.state === "merged"), closed: count((p) => p.state === "closed"),
        failingChecks: count((p) => p.checks_rollup === "failing"),
        awaitingReview: count((p) => p.state === "open" && Number(p.pending_requests) > 0 && Number(p.approvals) === 0),
        linkedOutsideScope: false, linkedNotLoaded: false,
        // G3d: linked pull requests whose own binding lost access are withheld.
        someUnavailable: (prs.get(r.id as string) ?? []).length > shown.length,
        coverage: "complete",
      };
    })();
    // A deleted user reads as no user, as Postgres's ON DELETE SET NULL on
    // last_work_user_id gives (sections 15.3 and 15.6).
    const storedWorkUser = (r.last_work_user_id as string | null) ?? null;
    const lastWorkUserId = storedWorkUser !== null && users.has(storedWorkUser) ? storedWorkUser : null;
    return {
      work: { ...toWork(r), lastWorkUserId },
      organizationId: this.scope.organizationId,
      boardId: this.scope.boardId,
      id: r.id as string,
      number: big(r.number),
      title: r.title as string,
      description: r.description as string,
      state: r.state as BoardStateCode,
      stateId: r.state_id as string,
      priority: Number(r.priority) as BoardPriority,
      assigneeMemberId: departed ? null : stored,
      dueDate: (r.due_date as string | null) ?? null,
      rank: big(r.rank),
      revisions: {
        title: big(r.title_rev), description: big(r.description_rev), state: big(r.state_rev),
        priority: big(r.priority_rev), assignee: big(r.assignee_rev) + (departed ? 1n : 0n), dueDate: big(r.due_date_rev),
        order: big(r.order_rev), archive: big(r.archive_rev),
      },
      archivedAt: r.archived_at == null ? null : new Date(r.archived_at as string),
      createdAt: new Date(r.created_at as string),
      updatedAt: new Date(r.updated_at as string),
      updatedAtKey: r.updated_at as string,
      lastWorkUserName: lastWorkUserId === null ? null : users.get(lastWorkUserId) ?? null,
      openQuestion: r.open_question_created_at == null ? null : (() => {
        const author = typeof r.open_question_author_id === "string" && users.has(r.open_question_author_id) ? r.open_question_author_id : null;
        return { authorUserId: author, authorName: author === null ? null : users.get(author)!, createdAt: new Date(r.open_question_created_at as string) };
      })(),
      assigneeName: member?.name ?? null,
      assigneeEffective: member?.writeCapable === true,
      pullRequests,
    };
  }

  private async context(organizationId: string, boardId: string, roles: BoardRolePolicy) {
    const [members, bindings] = await Promise.all([this.facts.members(organizationId, roles), this.facts.bindings(organizationId, boardId)]);
    return this.shape(members, bindings);
  }

  private shape(members: ReadonlyMap<string, BoardMemberFact>, bindings: ReadonlyMap<string, BoardGitHubBindingFact>) {
    const writeCapable = [...members].filter(([, m]) => m.writeCapable).map(([id]) => id);
    return { members, writeCapable, bindings, visible: visibleBindingsParam(bindings) };
  }

  private async withNames(rows: Row[], members: ReadonlyMap<string, BoardMemberFact>, bindings: ReadonlyMap<string, BoardGitHubBindingFact>): Promise<BoardIssueReadRecord[]> {
    const userIds = [...new Set(rows.flatMap((r) => [r.last_work_user_id as string | null, r.open_question_author_id as string | null])
      .filter((id): id is string => id !== null))];
    const users = userIds.length > 0 ? await this.facts.userNames(this.scope.organizationId, userIds) : new Map<string, string>();
    // The page's linked pull requests, from the same file.
    const prs = new Map<string, PrRow[]>();
    // Issues an import left, and board issues a pull request names by key (PRLINK L2).
    const ids = rows.map((r) => r.id as string);
    if (ids.length > 0) {
      const linked = this.db.query(`SELECT l.issue_id, p.state, p.checks_rollup, p.pending_requests, p.approvals, p.binding_id
        FROM board_pr_link l JOIN board_pr p ON p.id = l.pr_id WHERE l.issue_id IN (SELECT value FROM json_each(?))`)
        .all(JSON.stringify(ids)) as Array<PrRow & { issue_id: string }>;
      for (const p of linked) prs.set(p.issue_id, [...(prs.get(p.issue_id) ?? []), p]);
    }
    return rows.map((r) => this.toIssue(r, members, users, bindings, prs));
  }

  async listIssues(query: BoardIssueListQuery): Promise<{ rows: BoardIssueReadRecord[]; total: number }> {
    this.check(query.organizationId, query.boardId);
    const { members, writeCapable, bindings, visible } = await this.context(query.organizationId, query.boardId, query.roles);
    const { where, params } = this.filters(query, writeCapable);
    if (query.lastWorkedVia !== null) { where.push("last_work_origin = ?"); params.push(query.lastWorkedVia); }
    if (query.awaitingInput) where.push("open_question_comment_id IS NOT NULL");
    if (query.prRollup !== null) {
      const rollup = prRollupFilter(query.prRollup, visible);
      where.push(rollup.sql);
      params.push(...rollup.params);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const sort = query.sort;
    const keyset: string[] = [];
    const keysetParams: Param[] = [];
    if (sort.kind === "rank" && sort.afterRank !== null) {
      keyset.push("(rank > ? OR (rank = ? AND id > ?))");
      keysetParams.push(sort.afterRank, sort.afterRank, sort.afterId);
    }
    if (sort.kind === "updated" && sort.afterUpdatedAt !== null) {
      keyset.push("(updated_at < ? OR (updated_at = ? AND id < ?))");
      keysetParams.push(sort.afterUpdatedAt, sort.afterUpdatedAt, sort.afterId);
    }
    const pageWhere = [...where, ...keyset];
    const order = sort.kind === "rank" ? "rank ASC, id ASC" : "updated_at DESC, id DESC";
    // One read of one file: the total and the page come from the same state.
    const total = Number((this.db.query(`SELECT count(*) AS n FROM board_issue ${clause}`).get(...params) as { n: bigint }).n);
    const rows = this.db.query(`SELECT ${columns(this.stateId)} FROM board_issue ${pageWhere.length > 0 ? `WHERE ${pageWhere.join(" AND ")}` : ""}
      ORDER BY ${order} LIMIT ?`).all(...params, ...keysetParams, query.limit) as Row[];
    return { rows: await this.withNames(rows, members, bindings), total };
  }

  async findIssue(organizationId: string, boardId: string, issueId: string, roles: BoardRolePolicy): Promise<BoardIssueReadRecord | null> {
    this.check(organizationId, boardId);
    const row = this.db.query(`SELECT ${columns(this.stateId)} FROM board_issue WHERE id = ?`).get(issueId) as Row | null;
    if (!row) return null;
    const { members, bindings } = await this.context(organizationId, boardId, roles);
    return (await this.withNames([row], members, bindings))[0]!;
  }

  /** One read of one file is a consistent snapshot, so the file's counts
   *  need no statement timeout. The Postgres facts both groups filter by
   *  (members, and bindings for the pull request fact) are
   *  read under one, so a locked catalog answers both groups `timeout`, as
   *  the Postgres summary did, rather than holding the request (MED-1037).
   *  A board with any binding, in any status, is bound; only a bound board
   *  counts issues with open or failing pull requests. */
  async workSummary(query: BoardIssueFilterQuery): Promise<BoardWorkSummaryRecord> {
    this.check(query.organizationId, query.boardId);
    const facts = await this.facts.summaryFacts(query.organizationId, query.boardId, query.roles);
    if (!facts) {
      return { snapshotAt: this.now(), work: { status: "error", code: "timeout" }, pullRequests: { status: "error", code: "timeout" } };
    }
    const { writeCapable, bindings, visible } = this.shape(facts.members, facts.bindings);
    const { where, params } = this.filters(query, writeCapable);
    const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const counts = this.db.query(`SELECT
        coalesce(sum(state = 'in_progress' AND last_work_origin = 'token'), 0) AS in_progress_token,
        coalesce(sum(open_question_comment_id IS NOT NULL), 0) AS awaiting,
        coalesce(sum(${linkedPr(PR_OPEN)}), 0) AS open_prs,
        coalesce(sum(${linkedPr(PR_FAILING)}), 0) AS failing_prs
      FROM board_issue ${clause}`).get(visible, visible, ...params) as { in_progress_token: bigint; awaiting: bigint; open_prs: bigint; failing_prs: bigint };
    const bound = bindings.size > 0;
    return {
      snapshotAt: this.now(),
      work: { status: "ok", inProgressLastViaToken: Number(counts.in_progress_token), awaitingInput: Number(counts.awaiting) },
      pullRequests: { status: "ok", bound, withOpenPrs: bound ? Number(counts.open_prs) : 0, withFailingChecks: bound ? Number(counts.failing_prs) : 0 },
    };
  }
}
