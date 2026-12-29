import type { BoardStateCode } from "@filestor/shared/boards";

export type TicketTarget = import("@filestor/shared/issues").TicketReference;

export interface TicketSource {
  id: string;
  title: string;
  number: bigint;
  stateName: string;
  state: BoardStateCode;
}

export interface BoardTicketSet {
  id: string;
  archived: boolean;
  rev: bigint;
  targets: TicketTarget[];
}

/** Bound to one verified board file by the storage adapter. */
export interface BoardTicketRepository {
  forward(issueIds: readonly string[]): BoardTicketSet[];
  reverse(databaseId: string, ticketIds: readonly string[]): (TicketSource & { ticketId: string })[];
  apply(issueId: string, rev: bigint, add: TicketTarget[], remove: TicketTarget[]): void;
}

export interface BoardTicketReads {
  counts(organizationId: string, boardId: string, databaseId: string, ticketIds: readonly string[]): Promise<Map<string, number>>;
  forward(organizationId: string, boardId: string, issueIds: readonly string[]): Promise<BoardTicketSet[]>;
  reverse(organizationId: string, boardId: string, databaseId: string, ticketIds: readonly string[]): Promise<(TicketSource & { ticketId: string })[]>;
}

export interface IssueTombstones {
  tombstones(organizationId: string, ids: readonly string[]): Promise<ReadonlySet<string>>;
}
