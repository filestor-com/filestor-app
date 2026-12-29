import type { BoardAuditWriter } from "./board-ports";
import type { IssueLocation } from "./issue-store-ports";

export type IssueAuditRecord = Parameters<BoardAuditWriter["insert"]>[0];

export interface IssueAuditOutbox extends BoardAuditWriter {
  page(after: string, limit: number): IssueAuditRecord[];
  prune(ids: readonly string[]): void;
}

export interface IssueAuditDelivery {
  databaseIds(organizationId: string): Promise<string[]>;
  locate(organizationId: string, databaseId: string): Promise<IssueLocation | null>;
  deliver(organizationId: string, databaseId: string, records: readonly IssueAuditRecord[]): Promise<void>;
  acknowledged(organizationId: string, databaseId: string, ids: string[]): Promise<string[]>;
}
