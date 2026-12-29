// Ports for the custom-hostname guarded delete, the report-only sweep and the
// operator script (docs/design/publishing-custom-hostname-reconciliation.md).
// Declared beside their consuming services; implemented by the Cloudflare
// adapter and the Drizzle repositories.
import type { CustomHostnameState } from "./cloudflare-custom-hostname.service";
import type { TransactionDeadline } from "../utils/custom-hostname-lifecycle";

export type ProviderCallOptions = {
  /** Caller's abort signal (shutdown or a total deadline). */
  signal?: AbortSignal;
  /** Upper bound for this call; the adapter also applies its own 10 s cap. */
  timeoutMs?: number;
};

/** The provider surface of the guarded delete (section 5, rule 1). A 404 is
 *  thrown as an error that `isCustomHostnameNotFound` recognizes. */
export interface CustomHostnameObjectPort {
  get(hostnameId: string, options?: ProviderCallOptions): Promise<CustomHostnameState>;
  delete(hostnameId: string, options?: ProviderCallOptions): Promise<void>;
}

/** The provider surface of the report-only sweep (section 6.2). */
export interface CustomHostnameZonePort {
  readonly target: { apiBaseUrl: string; zoneId: string };
  zone(options?: ProviderCallOptions): Promise<{ accountId: string | null }>;
  list(page: number, perPage: number, options?: ProviderCallOptions): Promise<CustomHostnameState[]>;
  get(hostnameId: string, options?: ProviderCallOptions): Promise<CustomHostnameState>;
}

/** Claims re-read inside the guarded delete (section 5, rule 2). */
export interface CustomHostnameClaimReader {
  /** True when a profile stores `hostnameId` (verified or not), or a verified
   *  profile holds `hostname`. */
  isClaimed(hostname: string, hostnameId: string): Promise<boolean>;
}

/** One transaction on the dedicated release pool (decision R26): the pool
 *  checkout, the hostname advisory lock (taken first), every statement and
 *  every provider call inside `fn` share `deadline`. An exhausted deadline,
 *  a lock or statement timeout and a timed-out checkout raise
 *  CustomDomainBusyError; nothing is committed in that case. */
export interface CustomHostnameReleaseUnitOfWork {
  runLocked<T>(hostname: string, deadline: TransactionDeadline, fn: (claims: CustomHostnameClaimReader) => Promise<T>): Promise<T>;
}

/** The inline domain-change cleanup (section 6.4, decision R17): schedules a
 *  guarded `cleanup` release of the previously stored ID as a registered
 *  background task. Never awaited by the request. */
export interface CustomHostnameCleanupPort {
  scheduleRelease(hostname: string, hostnameId: string): void;
}

// --- Report sweep state (section 6.1) ---------------------------------------

export const SWEEP_CLASSIFICATIONS = ["young", "unowned", "claimed", "orphan_candidate", "unclassified", "gone"] as const;
export type SweepClassification = typeof SWEEP_CLASSIFICATIONS[number];
export type SweepCounts = Partial<Record<SweepClassification, number>>;

export type SweepLedgerRow = {
  objectId: string;
  hostname: string;
  classification: SweepClassification;
  providerCreatedAt: Date | null;
  metadataUserId: string | null;
  classifiedAt: Date;
};

export type SweepWrapPhase = "count" | "dangling" | "emit" | "publish";
export type SweepWrapCursor =
  | null
  | { classification: SweepClassification; objectId: string }
  | { hostnameId: string; userId: string };

export type SweepWrap = {
  phase: SweepWrapPhase;
  cursor: SweepWrapCursor;
  counts: SweepCounts;
  danglingCount: number;
};

export type SweepPublishedReport = {
  cycleId: number;
  wrappedAt: string;
  gaps: number;
  counts: SweepCounts;
  danglingCount: number;
};

export type SweepCycle = {
  cycleId: number;
  startedAt: string;
  nextPage: number;
  gaps: number;
  metadataSource: "list" | "detail";
  wrap: SweepWrap | null;
  lastWrapped: SweepPublishedReport | null;
};

export type SweepDanglingCandidate = {
  userId: string;
  customDomain: string | null;
  hostnameId: string;
  /** The cycle's ledger classification for the stored ID, or null when the
   *  cycle has no ledger row for it. */
  classification: SweepClassification | null;
};

export type SweepReference = {
  /** The ledger object ID or hostname this reference matched. */
  objectId: string;
  userId: string;
  domain: string | null;
  verified: boolean;
  via: "storedId" | "verifiedHostname";
};

/** Every method is one short transaction on the main pool, bounded by the
 *  sweep statement deadline (10 s). Every query filters on `target`. */
export interface CustomHostnameSweepStorePort {
  /** Step 3: lock `.target`; on a change, queue the old target's ledger for
   *  retirement, delete its cycle row and start a fresh cycle. */
  resolveTarget(fingerprint: string, now: Date): Promise<{ changed: boolean; previous: string | null }>;
  /** The target's cycle row, created fresh when absent. */
  loadCycle(fingerprint: string, now: Date): Promise<SweepCycle>;
  saveCycle(fingerprint: string, cycle: SweepCycle): Promise<void>;
  /** Step 4a: one bounded retirement batch from the queue's head entry.
   *  `deleted` rows were removed; `entryDone` means the head entry matched
   *  nothing and was removed; `idle` means the queue is empty. */
  retireBatch(batchSize: number): Promise<"deleted" | "entryDone" | "idle">;
  /** The subset of `objectIds` that already has a ledger row in the cycle. */
  classifiedObjectIds(fingerprint: string, cycleId: number, objectIds: string[]): Promise<Set<string>>;
  /** One batched claims query (step 6f). */
  claimsFor(objectIds: string[], hostnames: string[]): Promise<{ claimedIds: Set<string>; verifiedHostnames: Set<string> }>;
  /** Step 6g: insert the page's rows in one statement and, when given, save
   *  the advanced cycle row in the same transaction. */
  recordPage(fingerprint: string, cycleId: number, rows: SweepLedgerRow[], cycle: SweepCycle | null): Promise<void>;
  /** Count phase: the next `limit` ledger keys of the cycle after `after`, in
   *  `(classification, object_id)` order. */
  countBatch(fingerprint: string, cycleId: number, after: { classification: SweepClassification; objectId: string } | null, limit: number): Promise<Array<{ classification: SweepClassification; objectId: string }>>;
  /** Dangling phase: the next `limit` raw stored-ID profiles after `after`,
   *  in `(hostname_id, user_id)` order, each with the cycle's ledger row. */
  danglingBatch(fingerprint: string, cycleId: number, after: { hostnameId: string; userId: string } | null, limit: number): Promise<SweepDanglingCandidate[]>;
  /** Emit phase: the cycle's rows of one classification after `afterObjectId`. */
  emitBatch(fingerprint: string, cycleId: number, classification: SweepClassification, afterObjectId: string, limit: number): Promise<SweepLedgerRow[]>;
  /** Informational references for unowned rows (decision R28): stored-ID and
   *  verified-hostname matches, at most `perObjectLimit` per branch and key. */
  referencesFor(objectIds: string[], hostnames: string[], perObjectLimit: number): Promise<SweepReference[]>;
  /** Step 7d: publish `lastWrapped`, queue older cycles for retirement, clear
   *  `wrap` and start the next cycle, in one transaction. */
  publish(fingerprint: string, cycle: SweepCycle, now: Date): Promise<SweepCycle>;
  /** Read-only (operator script): the current `lastWrapped.cycleId` of a
   *  target's cycle row, or null. Never creates or resets state. */
  publishedCycleId(fingerprint: string): Promise<number | null>;
}

/** A session-level advisory lock on a dedicated client outside both pools
 *  (sweep step 2; script step 2). Null when another holder has it. */
export interface CustomHostnameSingletonPort {
  tryAcquire(): Promise<{ release(): Promise<void> } | null>;
}
