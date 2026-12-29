/**
 * The guarded delete (docs/design/publishing-custom-hostname-reconciliation.md
 * section 5, rule 1). This is the ONLY code that calls the provider's
 * `delete`; a census test pins that. Callers are the inline domain-change
 * cleanup (`origin: "cleanup"`) and the operator script (`origin:
 * "operator"`). The periodic sweep never deletes.
 *
 * One transaction on the dedicated release pool, under one total deadline T
 * that covers the pool checkout, the hostname lock wait, the claims re-read
 * and every provider call (decision R22). Each provider call is bounded by
 * `min(10 s, remaining)`, and none starts without budget.
 */
import {
  CUSTOM_DOMAIN_DEADLINES,
  CUSTOM_HOSTNAME_GRACE_MS,
  CustomDomainBusyError,
  CustomDomainOutcomeUnknownError,
  createDeadline,
  customHostnameInTeardown,
  customHostnameOwned,
  monotonicNow,
  validProviderCreatedAt,
  type TransactionDeadline,
} from "../utils/custom-hostname-lifecycle";
import { CloudflareCustomHostnameError, isCustomHostnameNotFound } from "./cloudflare-custom-hostname.service";
import type { CustomHostnameObjectPort, CustomHostnameReleaseUnitOfWork } from "./custom-hostname-ports";

export type GuardedReleaseOrigin = "cleanup" | "operator";

export type GuardedReleaseResult =
  | "deleted"
  | "notFound"
  | "wouldDelete"
  | "kept:claimed"
  | "kept:unowned"
  | "kept:hostnameMismatch"
  | "kept:young"
  | "kept:noCreatedAt"
  | "skipped:lockTimeout"
  | "skipped:shutdown"
  | "failed"
  | "ambiguous";

export type GuardedReleaseOutcome = { result: GuardedReleaseResult; detail: string | null };

export type ReleaseLogger = (level: "info" | "warn" | "error", message: string, fields: Record<string, unknown>) => void;

const defaultLogger: ReleaseLogger = (level, message, fields) => {
  const line = { event: "custom_hostname.release", ...fields };
  if (level === "error") console.error(message, line);
  else if (level === "warn") console.warn(message, line);
  else console.log(message, line);
};

export class CustomHostnameReleaseService {
  /** Process-wide "provider deletions closed" flag (decision R23). */
  private closed = false;
  private readonly now: () => number;
  private readonly deadlineNow: () => number;
  private readonly totalMs: number;
  private readonly providerCallMs: number;
  private readonly graceMs: number;
  private readonly log: ReleaseLogger;

  constructor(
    private readonly provider: CustomHostnameObjectPort,
    /** Null when no dedicated release pool exists (strict test
     *  initialization admits no raw connection); every release is then
     *  skipped and logged. */
    private readonly uow: CustomHostnameReleaseUnitOfWork | null,
    options: {
      /** Wall clock for provider ages (the grace period G): it is compared
       *  with Cloudflare's `created_at`, so it stays on Date.now. */
      now?: () => number;
      /** Clock for the total deadline T; defaults to a monotonic source, so a
       *  wall-clock step cannot end or extend it. */
      deadlineNow?: () => number;
      guardedDeleteMs?: number;
      providerCallMs?: number;
      graceMs?: number;
      log?: ReleaseLogger;
    } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.deadlineNow = options.deadlineNow ?? monotonicNow;
    this.totalMs = options.guardedDeleteMs ?? CUSTOM_DOMAIN_DEADLINES.guardedDeleteMs;
    this.providerCallMs = options.providerCallMs ?? CUSTOM_DOMAIN_DEADLINES.providerCallMs;
    this.graceMs = options.graceMs ?? CUSTOM_HOSTNAME_GRACE_MS;
    this.log = options.log ?? defaultLogger;
  }

  /** Shutdown step 1: no provider delete starts after this. An in-flight
   *  delete finishes its provider calls. */
  closeDeletions(): void {
    this.closed = true;
  }

  get deletionsClosed(): boolean {
    return this.closed;
  }

  /** Runs every guarded check under the hostname lock and, unless `dryRun`
   *  or a check refuses, deletes. Never throws. */
  async release(
    hostname: string,
    hostnameId: string,
    origin: GuardedReleaseOrigin,
    options: { dryRun?: boolean } = {},
  ): Promise<GuardedReleaseOutcome> {
    const fields = { origin, hostname, hostnameId };
    if (!this.uow) {
      this.log("warn", "Custom hostname release skipped: no release pool", fields);
      return { result: "skipped:lockTimeout", detail: "releasePoolUnavailable" };
    }
    const deadline = createDeadline(this.totalMs, this.deadlineNow);
    // Set once a provider delete has been sent, so a failure after it (for
    // example a COMMIT error) is never reported as "nothing happened".
    const sent: { outcome: GuardedReleaseOutcome | null } = { outcome: null };
    const settle = (outcome: GuardedReleaseOutcome): GuardedReleaseOutcome => (sent.outcome = outcome);
    try {
      return await this.uow.runLocked(hostname, deadline, async (claims) => {
        // Step 2: claims re-read under the lock.
        if (await claims.isClaimed(hostname, hostnameId)) {
          return { result: "kept:claimed", detail: null };
        }

        // Step 3: re-read this object from the provider.
        const read = await this.providerCall(deadline, (timeoutMs) => this.provider.get(hostnameId, { timeoutMs }));
        if (read.kind === "noBudget") {
          this.log("warn", "Custom hostname release skipped: no budget for the ownership read", fields);
          return { result: "skipped:lockTimeout", detail: "deadlineBeforeOwnershipRead" };
        }
        if (read.kind === "error") {
          if (isCustomHostnameNotFound(read.error)) return { result: "notFound", detail: null };
          this.log("warn", "Custom hostname release: ownership read failed; not deleted", { ...fields, error: errorText(read.error) });
          return { result: "failed", detail: `ownershipRead: ${errorText(read.error)}` };
        }
        const object = read.value;
        if (object.hostname !== hostname) {
          this.log("info", "unowned object left in place", { ...fields, reason: "hostnameMismatch" });
          return { result: "kept:hostnameMismatch", detail: null };
        }
        if (!customHostnameOwned(object.customMetadata)) {
          this.log("info", "unowned object left in place", { ...fields, reason: "noMarker" });
          return { result: "kept:unowned", detail: null };
        }
        if (origin === "operator") {
          const createdAt = validProviderCreatedAt(object.createdAt, this.now());
          if (!createdAt) return { result: "kept:noCreatedAt", detail: null };
          if (this.now() - createdAt.getTime() < this.graceMs) return { result: "kept:young", detail: createdAt.toISOString() };
        }

        // Step 4: shutdown check, immediately before the delete.
        if (this.closed) {
          this.log("warn", "Custom hostname release stopped: provider deletions are closed", fields);
          return { result: "skipped:shutdown", detail: null };
        }
        if (options.dryRun) return { result: "wouldDelete", detail: null };

        // Step 5: delete while holding the lock.
        if (deadline.remaining() <= 0) {
          this.log("warn", "Custom hostname release skipped: no budget for the delete", fields);
          return { result: "skipped:lockTimeout", detail: "deadlineBeforeDelete" };
        }
        // From the moment the delete is sent, a transaction failure (the
        // total deadline included) can no longer mean "nothing happened".
        settle({ result: "ambiguous", detail: "deleteInFlight" });
        const deleted = await this.providerCall(deadline, (timeoutMs) => this.provider.delete(hostnameId, { timeoutMs }));
        if (deleted.kind === "noBudget") {
          this.log("warn", "Custom hostname release skipped: no budget for the delete", fields);
          return settle({ result: "skipped:lockTimeout", detail: "deadlineBeforeDelete" });
        }
        if (deleted.kind === "error" && isCustomHostnameNotFound(deleted.error)) {
          return settle({ result: "notFound", detail: null });
        }
        if (deleted.kind === "error" && !uncertainOutcome(deleted.error)) {
          this.log("warn", "Custom hostname delete failed; the next report lists the object", { ...fields, error: errorText(deleted.error) });
          return settle({ result: "failed", detail: `delete: ${errorText(deleted.error)}` });
        }
        // From here the delete may have landed.
        settle({ result: "ambiguous", detail: deleted.kind === "error" ? `delete: ${errorText(deleted.error)}` : "unconfirmed" });

        // Step 6: confirm once, if any budget remains (decision R29).
        const confirm = await this.providerCall(deadline, (timeoutMs) => this.provider.get(hostnameId, { timeoutMs }));
        if (confirm.kind === "error" && isCustomHostnameNotFound(confirm.error)) {
          settle({ result: "deleted", detail: null });
        } else if (confirm.kind === "ok" && customHostnameInTeardown(confirm.value)) {
          settle({ result: "deleted", detail: `teardown:${confirm.value.status ?? confirm.value.sslStatus}` });
        } else {
          const detail = confirm.kind === "noBudget" ? "noBudgetToConfirm"
            : confirm.kind === "error" ? `confirm: ${errorText(confirm.error)}`
            : `status:${confirm.value.status ?? "missing"}`;
          settle({ result: "ambiguous", detail });
          this.log("error", "Custom hostname delete is ambiguous: not confirmed as removed", { ...fields, detail });
        }
        // Step 7: commit (the unit of work commits on return).
        return sent.outcome!;
      });
    } catch (err) {
      if (sent.outcome) {
        const outcome = sent.outcome;
        this.log("error", "Custom hostname release failed after its delete", { ...fields, result: outcome.result, error: errorText(err) });
        return outcome;
      }
      if (err instanceof CustomDomainBusyError) {
        this.log("warn", "Custom hostname release skipped: deadline", { ...fields, reason: err.reason });
        return { result: "skipped:lockTimeout", detail: err.reason };
      }
      if (err instanceof CustomDomainOutcomeUnknownError) {
        // Only reads ran before any delete; their commit outcome is moot.
        this.log("warn", "Custom hostname release skipped: deadline at commit", fields);
        return { result: "skipped:lockTimeout", detail: "commit" };
      }
      this.log("error", "Custom hostname release failed", { ...fields, error: errorText(err) });
      return { result: "failed", detail: errorText(err) };
    }
  }

  /** A provider call bounded by `min(providerCallMs, remaining)`; never
   *  started without remaining budget. */
  private async providerCall<T>(
    deadline: TransactionDeadline,
    call: (timeoutMs: number) => Promise<T>,
  ): Promise<{ kind: "ok"; value: T } | { kind: "error"; error: unknown } | { kind: "noBudget" }> {
    const remaining = deadline.remaining();
    if (remaining <= 0) return { kind: "noBudget" };
    const timeoutMs = Math.min(this.providerCallMs, remaining);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // The adapter bounds its own request; the race also bounds a port
      // implementation that ignores `timeoutMs`.
      const value = await Promise.race([
        call(timeoutMs),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new CloudflareCustomHostnameError("Custom hostname provider call timed out", undefined, true)), timeoutMs);
        }),
      ]);
      return { kind: "ok", value };
    } catch (error) {
      return { kind: "error", error };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** No HTTP answer (timeout or transport failure): the delete may have landed. */
function uncertainOutcome(err: unknown): boolean {
  return !(err instanceof CloudflareCustomHostnameError) || err.timedOut || err.status === undefined;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
