import { and, eq, lt } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { appSettings } from "../app-schema";
import type { DbExecutor } from "../executor";
import { DrizzleUnitOfWork } from "../unit-of-work";
import { lockPlatformOwnerForShare } from "./agent-release.repository";
import { AUDIT_RETENTION_SETTING } from "../../utils/platform-audit-values";
import type { PlatformOwnerFacts } from "../../services/agent-ports";
import type { AppSettingsRepository, RetentionSettingTransactionPort, RetentionSettingUnitOfWork } from "../../services/audit-ports";

/** Drizzle implementation of AppSettingsRepository — `app_settings`
 *  key-value rows (audit retention today; setup flags join in slice 8). */
export class DrizzleAppSettingsRepository implements AppSettingsRepository {
  constructor(private readonly db: DbExecutor) {}

  async get(name: string): Promise<string | null> {
    const row = await this.db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.name, name))
      .limit(1)
      .then((rows) => rows[0]);
    return row?.value ?? null;
  }

  async upsert(name: string, value: string, updatedByUserId: string): Promise<void> {
    await this.db
      .insert(appSettings)
      .values({
        name,
        value,
        updatedAt: new Date(),
        updatedByUserId,
      })
      .onConflictDoUpdate({
        target: appSettings.name,
        set: {
          value,
          updatedAt: new Date(),
          updatedByUserId,
        },
      });
  }

  async deleteIfUpdatedBefore(name: string, cutoff: Date): Promise<void> {
    await this.db
      .delete(appSettings)
      .where(and(eq(appSettings.name, name), lt(appSettings.updatedAt, cutoff)));
  }

  async insertIfAbsent(name: string, value: string): Promise<boolean> {
    const inserted = await this.db
      .insert(appSettings)
      .values({ name, value, updatedAt: new Date(), updatedByUserId: null })
      .onConflictDoNothing()
      .returning({ name: appSettings.name });
    return inserted.length === 1;
  }

  async deleteByName(name: string): Promise<void> {
    await this.db.delete(appSettings).where(eq(appSettings.name, name));
  }
}

/** The stored raw retention value; with `lock`, the row `FOR UPDATE` (K/1b
 *  redemption leaf lock and handler compare-and-set). Raw value only. */
export async function readRetentionRaw(db: DbExecutor, lock: boolean): Promise<string | null> {
  const select = db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.name, AUDIT_RETENTION_SETTING));
  const [row] = lock ? await select.for("update") : await select;
  return row?.value ?? null;
}

/** K/1b handler-time write transaction of a bound token retention update. */
export class DrizzleRetentionSettingTransactionRepository implements RetentionSettingTransactionPort {
  constructor(private readonly db: DbExecutor) {}
  lockOwnerForShare(userId: string): Promise<PlatformOwnerFacts | null> { return lockPlatformOwnerForShare(this.db, userId); }
  lockRetentionRaw(): Promise<string | null> { return readRetentionRaw(this.db, true); }
  async updateRetentionIfCurrent(expected: string, value: string, updatedByUserId: string, now: Date): Promise<boolean> {
    const rows = await this.db.update(appSettings).set({ value, updatedAt: now, updatedByUserId })
      .where(and(eq(appSettings.name, AUDIT_RETENTION_SETTING), eq(appSettings.value, expected))).returning({ name: appSettings.name });
    return rows.length === 1;
  }
  async insertRetentionIfAbsent(value: string, updatedByUserId: string, now: Date): Promise<boolean> {
    const rows = await this.db.insert(appSettings).values({ name: AUDIT_RETENTION_SETTING, value, updatedAt: now, updatedByUserId })
      .onConflictDoNothing({ target: appSettings.name }).returning({ name: appSettings.name });
    return rows.length === 1;
  }
}

export function createRetentionSettingUnitOfWork(db: NodePgDatabase<typeof schema>): RetentionSettingUnitOfWork {
  return new DrizzleUnitOfWork(db, (tx) => ({ settings: new DrizzleRetentionSettingTransactionRepository(tx) }));
}
