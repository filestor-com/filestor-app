import type { Root } from "../types";
import type { BoardObjectRead, BoardObjectWrite, BoardWriteOptions } from "./board-store-ports";

export class IssueStorageError extends Error {
  constructor(readonly code: string, readonly missing = false) {
    super(code);
  }
}

declare const issueDatabaseBrand: unique symbol;
export type IssueDatabase = { readonly [issueDatabaseBrand]: true };

export interface IssueLocation {
  readonly root: Root;
  readonly databaseId: string;
}

export interface IssuePublishGuard {
  whilePresent(location: IssueLocation, upload: () => Promise<BoardObjectWrite>): Promise<BoardObjectWrite | null>;
}

export interface IssueObjectTransport {
  getIssueDatabaseObject(root: Root, databaseId: string, ifNoneMatch?: string): Promise<BoardObjectRead>;
  putIssueDatabaseObject(
    root: Root, databaseId: string, body: Uint8Array, condition: { ifMatch: string } | { ifNoneMatch: "*" },
  ): Promise<BoardObjectWrite>;
  deleteIssueDatabaseObject(root: Root, databaseId: string): Promise<void>;
}

export interface IssueStore {
  create(location: IssueLocation): Promise<boolean>;
  destroy(location: IssueLocation): Promise<void>;
  read<T>(location: IssueLocation, read: (db: IssueDatabase) => T | Promise<T>): Promise<T>;
  /** A conditional upload conflict reruns the callback on a fresh snapshot.
   *  Keep all side effects inside the file transaction. */
  write<T>(location: IssueLocation, write: (db: IssueDatabase) => T | Promise<T>, options?: BoardWriteOptions): Promise<T>;
}
