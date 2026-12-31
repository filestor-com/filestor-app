import type { Root } from "../types";
import type { ContextBinding, SavedInstruction } from "./agent-context.service";
import type { BoardObjectRead, BoardObjectWrite } from "./board-store-ports";
import { DomainError } from "./errors";
import { R2SnapshotStore, type SnapshotSchema } from "./r2-snapshot-store";

export interface ContextLocation { root: Root; databaseId: string; teamOrganizationId?: string }
export interface RecordKey { recordId: string; recordKey: string }
export interface PersonalList { owner: ContextBinding; items: SavedInstruction[] }
export interface TeamBinding {
  rootId: string;
  databaseId: string;
  policyRevision: string;
  mode: "optional" | "required";
}
export interface ContextCatalog {
  role: string;
  metadata: string | null;
  team: TeamBinding | null;
  loadRoot(id: string): Promise<Root | null>;
  hasGrant(id: string): Promise<boolean>;
  teamKey(): Promise<RecordKey | null>;
  attachTeam(rootId: string): Promise<string>;
  detachTeam(): Promise<void>;
  saveTeam(key: RecordKey | null): Promise<void>;
  changePolicy(mode: "optional" | "required"): Promise<string>;
  editors(ids: string[]): Promise<Map<string, string>>;
  storage: { rootId: string; databaseId: string; teamOrganizationId?: string } | null;
  attach(rootId: string): Promise<string>;
  detach(): Promise<void>;
  legacy(): Promise<PersonalList[]>;
  retireLegacy(): Promise<void>;
  current(): Promise<RecordKey | null>;
  recordIds(): Promise<string[]>;
  save(owner: ContextBinding, key: RecordKey | null): Promise<void>;
}

export interface ContextFiles {
  create(location: ContextLocation, lists: PersonalList[]): Promise<RecordKey[]>;
  read(location: ContextLocation, key: RecordKey | null): Promise<SavedInstruction[]>;
  publish(location: ContextLocation, live: string[], items: SavedInstruction[]): Promise<RecordKey | null>;
  destroy(location: ContextLocation): Promise<void>;
}

interface ContextTransport {
  getContextObject(root: Root, databaseId: string, etag?: string): Promise<BoardObjectRead>;
  putContextObject(root: Root, databaseId: string, body: Uint8Array, condition: { ifMatch: string } | { ifNoneMatch: "*" }): Promise<BoardObjectWrite>;
  deleteContextObject(root: Root, databaseId: string): Promise<void>;
}

export function unavailable() {
  return new DomainError("Agent Context storage unavailable", 503);
}

export class R2ContextStore extends R2SnapshotStore<ContextLocation, Parameters<SnapshotSchema["initialize"]>[0]> {
  readonly unavailable = unavailable;

  constructor(transport: ContextTransport, cacheDir: string, schema: SnapshotSchema) {
    super({
      id: location => location.databaseId,
      get: ({ root, databaseId }, etag) => transport.getContextObject(root, databaseId, etag),
      put: ({ root, databaseId }, body, condition) => transport.putContextObject(root, databaseId, body, condition),
      delete: ({ root, databaseId }) => transport.deleteContextObject(root, databaseId),
      error: unavailable,
    }, schema, cacheDir);
  }
}
