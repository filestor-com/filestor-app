import type { AuditEvent, AuditRow } from "./audit.service";

/** Sole accessor for `audit_log`. The service keeps retry + sampled
 *  pruning + the metadata cap; row reads/writes live in the adapter. */
export interface AuditRepository {
  insert(row: AuditEvent & { id: string; createdAt: Date; metadata: Record<string, unknown> | null }): Promise<void>;
  listForOrganization(params: AuditListParams): Promise<AuditRow[]>;
  countForOrganization(params: AuditCountParams): Promise<number>;
  /** DELETE rows strictly older than `cutoff`; returns rows removed. */
  deleteOlderThan(cutoff: Date): Promise<number>;
}

export interface AuditListParams {
  organizationId: string;
  actorUserId?: string | null;
  action?: string | null;
  since?: Date | null;
  before?: Date | null;
  /** Tiebreaker for the `before` cursor when multiple rows share
   *  `createdAt`. Required for stable pagination over busy windows. */
  beforeId?: string | null;
  limit?: number;
}

export interface AuditCountParams {
  organizationId: string;
  actorUserId?: string | null;
  action?: string | null;
  since?: Date | null;
}

/** Generic `app_settings` key-value accessor — shared by the audit
 *  retention setting and the setup-claim sentinel. */
export interface AppSettingsRepository {
  get(name: string): Promise<string | null>;
  upsert(name: string, value: string, updatedByUserId: string): Promise<void>;
  /** Delete rows for `name` whose updatedAt is older than `cutoff` —
   *  the setup-claim stale sweep. */
  deleteIfUpdatedBefore(name: string, cutoff: Date): Promise<void>;
  /** INSERT ... ON CONFLICT DO NOTHING — returns true when the row was
   *  inserted (claim acquired), false when it already existed. */
  insertIfAbsent(name: string, value: string): Promise<boolean>;
  deleteByName(name: string): Promise<void>;
}

/** K/1b bound (reviewed) token retention update: one write transaction in the
 *  §6.5 order owner `FOR SHARE` → `app_settings` row `FOR UPDATE` → write. */
export interface RetentionSettingTransactionPort {
  lockOwnerForShare(userId: string): Promise<import("./agent-ports").PlatformOwnerFacts | null>;
  /** The stored raw value under `FOR UPDATE`, or null without a row. */
  lockRetentionRaw(): Promise<string | null>;
  /** Conditional write: true only when exactly one row held `expected`. */
  updateRetentionIfCurrent(expected: string, value: string, updatedByUserId: string, now: Date): Promise<boolean>;
  /** `INSERT … ON CONFLICT (name) DO NOTHING RETURNING`: false when a
   *  concurrent insert won. */
  insertRetentionIfAbsent(value: string, updatedByUserId: string, now: Date): Promise<boolean>;
}
export type RetentionSettingUnitOfWork = import("./unit-of-work").UnitOfWork<{ settings: RetentionSettingTransactionPort }>;
