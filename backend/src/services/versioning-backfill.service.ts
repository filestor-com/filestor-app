// Boot backfill: enable bucket versioning on S3 roots that have
// never had it on. New S3 roots get versioning at creation time; this
// catches roots created before that default landed. Extracted from the
// index.ts composition root (which schedules it as a background task)
// so the policy is testable without booting the process.
import type { Root } from "../types";
import { VersioningNotSupportedError, isAccessDeniedError } from "./object-storage";
import { mapWithConcurrency, withTimeout } from "../utils/concurrency";

/** Every R2/S3 root in the DB — RootService.listAllObjectStorageRoots. */
export interface VersioningBackfillRootsPort {
  listAllObjectStorageRoots(): Promise<Root[]>;
}

/** Bucket versioning probe/toggle — R2StorageService at the composition root. */
export interface VersioningBackfillStoragePort {
  getVersioningStatus(root: Root): Promise<"Enabled" | "Suspended" | "Disabled">;
  setVersioning(root: Root, enable: boolean): Promise<void>;
}

export interface VersioningBackfillDeps {
  roots: VersioningBackfillRootsPort;
  storage: VersioningBackfillStoragePort;
}

const BACKFILL_CONCURRENCY = 4;
const BACKFILL_TIMEOUT_MS = 15_000;

/**
 * Only "Disabled" (never-enabled) buckets are flipped — "Suspended"
 * means an admin explicitly turned versioning off via the storage page,
 * and re-enabling it on every restart would silently override that
 * decision and resume storage costs. We treat Suspended as load-bearing
 * state and leave it alone.
 *
 * PutBucketVersioning is idempotent so the sweep is safe to re-run;
 * per-root failures (missing s3:PutBucketVersioning IAM permission, S3
 * outage, credentials revoked, etc.) are logged and non-fatal — the
 * admin can retry from the storage page later. Never throws.
 */
export async function backfillBucketVersioning(deps: VersioningBackfillDeps): Promise<void> {
  try {
    const roots = await deps.roots.listAllObjectStorageRoots();
    await mapWithConcurrency(roots, BACKFILL_CONCURRENCY, async (root) => {
      if (root.provider !== "s3") return;
      try {
        const status = await withTimeout(
          deps.storage.getVersioningStatus(root),
          BACKFILL_TIMEOUT_MS,
          `Versioning probe timed out for ${root.id}`,
        );
        if (status !== "Disabled") return;
        await withTimeout(
          deps.storage.setVersioning(root, true),
          BACKFILL_TIMEOUT_MS,
          `Versioning update timed out for ${root.id}`,
        );
        console.log("Boot backfill: enabled versioning on", { rootId: root.id, name: root.name });
      } catch (err) {
        // A bucket can allow object access without versioning controls.
        if (err instanceof VersioningNotSupportedError || isAccessDeniedError(err)) return;
        console.warn("Boot backfill: couldn't enable versioning on root", {
          rootId: root.id,
          name: root.name,
          err: (err as Error).message,
        });
      }
    });
  } catch (err) {
    console.error("Versioning boot backfill failed (non-fatal)", { err });
  }
}
