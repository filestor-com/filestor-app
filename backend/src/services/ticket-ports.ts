import type { BoardPriority, BoardStateCode } from "@filestor/shared/boards";
import type { TicketField, TicketFields, TicketRevisions } from "@filestor/shared/issues";
import type { BoardAuditRequest, BoardReceiptRepository, BoardRolePolicy, WorkAttribution } from "./board-ports";
import type { RequestContext } from "./request-context";
import type { TicketIdentityRepository } from "./ticket-identity.service";

export interface TicketState { id: string; name: string; category: BoardStateCode }
export interface TicketRow extends TicketFields {
  id: string;
  state: BoardStateCode;
  priority: BoardPriority;
  revisions: TicketRevisions;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  humanStateChangedAt: string;
  lastWork: WorkAttribution & { userId: string; at: string };
}

export interface TicketActivity extends WorkAttribution {
  id: string;
  ticketId: string;
  actorUserId: string;
  action: string;
  fields: (TicketField | "archive")[];
  createdAt: string;
}

export type TicketSummary = Pick<TicketRow, "id" | "updatedAt" | "title" | "type" | "stateId" | "state" | "priority" | "assigneeMemberId" | "archivedAt">;

export interface TicketRepository {
  summaries(): TicketSummary[];
  states(): TicketState[];
  get(id: string): TicketRow | null;
  insert(row: TicketRow): void;
  save(row: TicketRow): void;
  record(activity: TicketActivity): void;
}

export interface TicketMembers extends Pick<BoardReceiptRepository, "findMemberRole" | "findMemberId"> {
  userNames(organizationId: string, ids: readonly string[]): Promise<ReadonlyMap<string, string>>;
  members(organizationId: string, roles: BoardRolePolicy): Promise<ReadonlyMap<string, { name: string | null; writeCapable: boolean }>>;
  isAssignable(organizationId: string, memberId: string, roles: BoardRolePolicy): Promise<boolean>;
}

export interface TicketCommentRecord {
  id: string;
  ticketId: string;
  author: string;
  body: string | null;
  bodyRev: string;
  editedAt: string | null;
  redactedAt: string | null;
}

export interface TicketDiscussion {
  count(ticketId: string): number;
  get(ticketId: string, id: string): TicketCommentRecord | null;
  save(comment: TicketCommentRecord): void;
  page(ticketId: string, before: string[] | null, limit: number): TicketActivity[];
}

export interface TicketLayoutRepository {
  revision(): bigint;
  defaults(): string[];
  counts(): Map<string, { active: number; archived: number }>;
  arrange(states: TicketState[]): void;
  move(from: string, to: TicketState, at: string): string[];
  finish(removed: string[], defaults?: string[]): void;
}

export interface TicketSuggestions {
  get(ticketId: string, proposalId: string): import("@filestor/shared/issues").TicketProposal | null;
  insert(ticketId: string, proposalId: string, titles: string[]): void;
  accept(proposalId: string, expectedRev: string, children: { id: string; childId: string }[]): void;
}

export interface TicketFile {
  suggestions: TicketSuggestions;
  layout: TicketLayoutRepository;
  discussion: TicketDiscussion;
  identities: TicketIdentityRepository;
  tickets: TicketRepository;
  receipts: BoardReceiptRepository;
}

export interface TicketCommand {
  ctx: RequestContext;
  databaseId: string;
  requestKey: string;
  request: BoardAuditRequest;
  work: WorkAttribution;
}
