/**
 * The operator-run guarded delete (docs/design/
 * publishing-custom-hostname-reconciliation.md section 6.3, decisions R24 and
 * R30). Explicit, ordered IDs only; a dry run by default that ends in a
 * receipt of the `wouldDelete` set; a confirmed run that must present that
 * exact receipt. Every ID goes through the guarded delete, which re-checks
 * everything under the hostname lock.
 *
 * `backend/scripts/custom-hostname-delete.ts` is the composition root that
 * wires this to the real provider, database and process signals.
 */
import { customHostnameTargetFingerprint, CUSTOM_DOMAIN_DEADLINES } from "../utils/custom-hostname-lifecycle";
import { isCustomHostnameNotFound } from "./cloudflare-custom-hostname.service";
import type {
  CustomHostnameObjectPort,
  CustomHostnameSingletonPort,
  CustomHostnameSweepStorePort,
  CustomHostnameZonePort,
} from "./custom-hostname-ports";
import type { CustomHostnameReleaseService, GuardedReleaseResult } from "./custom-hostname-release.service";

export const OPERATOR_MAX_IDS = 200;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Exit codes (decision R30; 8 added in the Codex review on #246). When
 *  several apply: 1 > 7 > 0. */
export const OPERATOR_EXIT = Object.freeze({
  complete: 0,
  failedOrAmbiguous: 1,
  noProvider: 2,
  locked: 3,
  receiptRefused: 4,
  invalidArguments: 5,
  targetUnavailable: 6,
  incomplete: 7,
  lockUnavailable: 8,
});

export type OperatorResult = GuardedReleaseResult;

export type OperatorReceipt = { receipt: "v1"; target: string; cycleId: number | null; ids: string[] };

export type OperatorArgs = { ids: string[]; confirm: boolean; receipt: string | null };

/** Parses `--ids <id,…> [--confirm --receipt '<json>']`. Null on any invalid
 *  argument (exit 5): unknown or repeated flags, missing or bad or duplicate
 *  IDs, more than 200, `--confirm` without `--receipt` or the reverse. */
export function parseOperatorArgs(argv: string[]): OperatorArgs | null {
  let ids: string[] | null = null;
  let confirm = false;
  let receipt: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--ids") {
      if (ids !== null || i + 1 >= argv.length) return null;
      ids = argv[++i].split(",").map((id) => id.trim());
    } else if (arg === "--confirm") {
      if (confirm) return null;
      confirm = true;
    } else if (arg === "--receipt") {
      if (receipt !== null || i + 1 >= argv.length) return null;
      receipt = argv[++i];
    } else {
      return null;
    }
  }
  if (!ids || ids.length === 0 || ids.length > OPERATOR_MAX_IDS) return null;
  if (ids.some((id) => !ID_RE.test(id)) || new Set(ids).size !== ids.length) return null;
  if (confirm !== (receipt !== null)) return null;
  return { ids, confirm, receipt };
}

function parseReceipt(raw: string): OperatorReceipt | null {
  try {
    const value = JSON.parse(raw) as Partial<OperatorReceipt>;
    if (!value || value.receipt !== "v1" || typeof value.target !== "string") return null;
    if (value.cycleId !== null && !Number.isSafeInteger(value.cycleId)) return null;
    if (!Array.isArray(value.ids) || value.ids.some((id) => typeof id !== "string")) return null;
    return { receipt: "v1", target: value.target, cycleId: value.cycleId ?? null, ids: value.ids };
  } catch {
    return null;
  }
}

export type OperatorLine = Record<string, unknown>;

export class CustomHostnameOperatorDelete {
  private shuttingDown = false;
  private readonly providerCallMs: number;

  constructor(private readonly deps: {
    provider: (CustomHostnameObjectPort & CustomHostnameZonePort) | null;
    release: CustomHostnameReleaseService | null;
    store: Pick<CustomHostnameSweepStorePort, "publishedCycleId">;
    operatorLock: CustomHostnameSingletonPort;
    emit: (line: OperatorLine) => void;
    providerCallMs?: number;
  }) {
    this.providerCallMs = deps.providerCallMs ?? CUSTOM_DOMAIN_DEADLINES.providerCallMs;
  }

  /** SIGINT/SIGTERM: close provider deletions; no new ID starts. The
   *  in-flight guarded delete finishes its provider call. */
  requestShutdown(): void {
    this.shuttingDown = true;
    this.deps.release?.closeDeletions();
  }

  /** Runs the procedure and returns the exit code; output goes to `emit`. */
  async run(argv: string[]): Promise<number> {
    const args = parseOperatorArgs(argv);
    if (!args) {
      this.deps.emit({ error: "invalid arguments", usage: "--ids <id,id,…> [--confirm --receipt '<receipt JSON>']" });
      return OPERATOR_EXIT.invalidArguments;
    }
    const provider = this.deps.provider;
    const release = this.deps.release;
    if (!provider || !release) {
      this.deps.emit({ error: "no custom-hostname provider is configured" });
      return OPERATOR_EXIT.noProvider;
    }
    let lock: { release(): Promise<void> } | null;
    try {
      lock = await this.deps.operatorLock.tryAcquire();
    } catch (err) {
      // Connecting or the lock query failed or timed out (the dedicated
      // client was closed): nothing ran.
      this.deps.emit({ error: `operator lock unavailable: ${err instanceof Error ? err.message : String(err)}` });
      return OPERATOR_EXIT.lockUnavailable;
    }
    if (!lock) {
      this.deps.emit({ error: "another operator run holds the operator lock" });
      return OPERATOR_EXIT.locked;
    }
    try {
      // Step 3: the target, read-only.
      let accountId: string | null = null;
      try {
        accountId = (await provider.zone({ timeoutMs: this.providerCallMs })).accountId;
      } catch {
        accountId = null;
      }
      if (!accountId) {
        this.deps.emit({ error: "target unavailable: the zone read failed or carried no account.id" });
        return OPERATOR_EXIT.targetUnavailable;
      }
      const target = customHostnameTargetFingerprint({ ...provider.target, accountId });
      const publishedCycleId = await this.deps.store.publishedCycleId(target);
      if (args.confirm) {
        const receipt = parseReceipt(args.receipt!);
        const refusal = !receipt ? "malformed receipt"
          : receipt.ids.length !== args.ids.length || receipt.ids.some((id, i) => id !== args.ids[i]) ? "--ids differs from the receipt"
          : receipt.target !== target ? "the receipt is for a different target"
          : receipt.cycleId !== publishedCycleId ? "a newer report was published since the dry run"
          : null;
        if (refusal) {
          this.deps.emit({ error: `receipt refused: ${refusal}` });
          return OPERATOR_EXIT.receiptRefused;
        }
      }

      // Step 4: each ID, in order, exactly once.
      const results: Array<{ id: string; result: OperatorResult }> = [];
      for (const id of args.ids) {
        if (this.shuttingDown) {
          results.push({ id, result: "skipped:shutdown" });
          this.deps.emit({ id, hostname: null, result: "skipped:shutdown", detail: null });
          continue;
        }
        const { hostname, result, detail } = await this.attempt(provider, release, id, !args.confirm);
        results.push({ id, result });
        this.deps.emit({ id, hostname, result, detail });
      }

      const counts: Record<string, number> = {};
      for (const { result } of results) counts[result] = (counts[result] ?? 0) + 1;
      const exitCode = results.some(({ result }) => result === "failed" || result === "ambiguous") ? OPERATOR_EXIT.failedOrAmbiguous
        : results.some(({ result }) => result.startsWith("skipped:")) ? OPERATOR_EXIT.incomplete
        : OPERATOR_EXIT.complete;
      this.deps.emit({ summary: { dryRun: !args.confirm, target, cycleId: publishedCycleId, results: counts, exitCode } });
      if (!args.confirm) {
        const wouldDelete = results.filter(({ result }) => result === "wouldDelete").map(({ id }) => id);
        if (wouldDelete.length > 0) {
          const receipt: OperatorReceipt = { receipt: "v1", target, cycleId: publishedCycleId, ids: wouldDelete };
          this.deps.emit(receipt);
        }
      }
      return exitCode;
    } finally {
      await lock.release().catch(() => {});
    }
  }

  /** The hostname read outside the lock, then the guarded delete (dry run:
   *  up to the delete call). */
  private async attempt(
    provider: CustomHostnameObjectPort,
    release: CustomHostnameReleaseService,
    id: string,
    dryRun: boolean,
  ): Promise<{ hostname: string | null; result: OperatorResult; detail: string | null }> {
    let hostname: string;
    try {
      hostname = (await provider.get(id, { timeoutMs: this.providerCallMs })).hostname;
    } catch (err) {
      if (isCustomHostnameNotFound(err)) return { hostname: null, result: "notFound", detail: null };
      return { hostname: null, result: "failed", detail: `hostnameRead: ${err instanceof Error ? err.message : String(err)}` };
    }
    const outcome = await release.release(hostname, id, "operator", { dryRun });
    return { hostname, result: outcome.result, detail: outcome.detail };
  }
}
