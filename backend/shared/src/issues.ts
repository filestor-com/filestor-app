import type { BoardPriority, BoardReadMode, BoardStateCode, ReplaceBoardStatesRequest } from "./boards";

export const TICKET_LIMIT = 10_000;
export const TICKET_LEVELS = 32;
export const TICKET_KEY_MAX = 202;
export const TICKET_PAGE_MAX = 50;
export const TICKET_DELTA_LIMIT = 16;

export interface TicketReference {
  databaseId: string;
  ticketId: string;
}

export interface TicketLinkDelta {
  expectedRev: string;
  add: TicketReference[];
  remove: TicketReference[];
}

export interface LinkedTicket extends TicketReference {
  databaseName: string;
  key: string;
  title: string;
  stateName: string;
}

export interface TicketLinks {
  issueId: string;
  rev: string;
  items: LinkedTicket[];
  incomplete: boolean;
}

export interface BoardBacklinks {
  items: { boardId: string; boardName: string; issueId: string; key: string; title: string; stateName: string }[];
  incomplete: boolean;
  nextCursor: string | null;
}

export const TICKET_TYPES = ["epic", "story", "task", "bug", "investigation"] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

export interface TicketFields {
  title: string;
  description: string;
  type: TicketType;
  stateId: string;
  priority: BoardPriority;
  assigneeMemberId: string | null;
  dueDate: string | null;
  labels: string[];
}

export type TicketField = keyof TicketFields;
export type TicketRevisions = Record<TicketField | "archive", string>;
export type CreateTicketInput = Partial<TicketFields> & { title: string; parentId?: string | null };
export interface EditTicketInput {
  fields: Partial<TicketFields>;
  expected: Partial<TicketRevisions>;
}

export interface Ticket extends TicketFields {
  ancestors: { id: string; key: string }[];
  progress: TicketListItem["progress"];
  id: string;
  databaseId: string;
  parentId: string | null;
  key: string;
  state: BoardStateCode;
  stateName: string;
  assigneeName: string | null;
  assigneeEffective: boolean;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  revisions: TicketRevisions;
  lastWork: { userId: string; origin: "session" | "token"; clientLabel: string | null; at: string };
}

export interface TicketQuery {
  sort?: "key" | "updated";
  boardCounts?: boolean;
  mode?: "tree" | "flat" | "roots" | "children";
  parentId?: string;
  archived?: boolean;
  closed?: boolean;
  assignee?: string;
  stateIds?: string[];
  search?: string;
  limit?: number;
  cursor?: string;
}

export interface TicketListItem extends Pick<Ticket, "id" | "key" | "title" | "type" | "parentId" | "stateId" |
    "state" | "stateName" | "priority" | "assigneeMemberId" | "assigneeEffective" | "assigneeName" | "archivedAt"> {
  boardIssueCount?: number | null;
  context: boolean;
  depth: number;
  hasChildren: boolean;
  progress: { total: number; done: number; canceled: number };
}

export interface TicketPage {
  items: TicketListItem[];
  matches: number;
  nextCursor: string | null;
}

export interface TicketLayout {
  assignees: { id: string; name: string | null }[];
  rev: string;
  states: { id: string; name: string; category: BoardStateCode; active: number; archived: number }[];
  defaultStateIds: string[];
}

export type ReplaceTicketStates = ReplaceBoardStatesRequest & { defaultStateIds?: string[] };

export interface TicketComment {
  id: string;
  body: string | null;
  bodyRev: string;
  editedAt: string | null;
  redactedAt: string | null;
  canEdit: boolean;
  canRedact: boolean;
}

export interface TicketSuggestion {
  id: string;
  title: string;
  childId: string | null;
}

export interface TicketProposal {
  id: string;
  rev: string;
  items: TicketSuggestion[];
}

export interface AcceptSuggestions {
  expectedRev: string;
  suggestionIds: string[];
}

export interface TicketEvent {
  proposal: TicketProposal | null;
  id: string;
  ticketId: string;
  action: string;
  actorName: string | null;
  actorUserId: string;
  createdAt: string;
  origin: "session" | "token";
  clientLabel: string | null;
  fields: string[];
  comment: TicketComment | null;
}

export interface TicketEventPage {
  items: TicketEvent[];
  nextCursor: string | null;
}

export interface IssueDatabase {
  pairedBoardId?: string | null;
  id: string;
  key: string;
  name: string;
  rootId: string;
  readMode: BoardReadMode;
  settingsRev: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  capabilities: { read: boolean; write: boolean; manage: boolean };
  /** Included only in a manager's detail response. */
  groupIds?: string[];
}

export interface IssueDirectory {
  items: IssueDatabase[];
  canCreate: boolean;
}

export interface CreateIssueDatabaseInput {
  key: string;
  name: string;
  rootId: string;
  readMode: BoardReadMode;
  groupIds: string[];
}

export interface IssueDatabaseRevision {
  expectedSettingsRev: string;
}

export type UpdateIssueDatabaseInput = IssueDatabaseRevision & { pairedBoardId?: string | null } &
  Partial<Pick<CreateIssueDatabaseInput, "name" | "readMode" | "groupIds">>;
