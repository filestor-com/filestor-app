/**
 * The report-only custom-hostname sweep (docs/design/
 * publishing-custom-hostname-reconciliation.md section 6.2, decisions R20,
 * R21, R25, R27 and R28). It classifies the zone's custom hostnames into a
 * per-cycle ledger and emits an advisory report. It NEVER deletes: it holds
 * no deletion port at all. Deletion happens only through the guarded delete
 * (inline cleanup and the operator script).
 *
 * Every run is bounded: P pages, C detail reads, R retirement batches, B wrap
 * batches and E detail lines. Lines are emitted at least once with a stable
 * dedup key; coverage is best effort.
 */
import {
  CUSTOM_DOMAIN_DEADLINES,
  CUSTOM_HOSTNAME_GRACE_MS,
  customHostnameMetadataUserId,
  customHostnameOwned,
  customHostnameTargetFingerprint,
  monotonicNow,
  validProviderCreatedAt,
} from "../utils/custom-hostname-lifecycle";
import { isCustomHostnameNotFound, type CustomHostnameState } from "./cloudflare-custom-hostname.service";
import type {
  CustomHostnameSingletonPort,
  CustomHostnameSweepStorePort,
  CustomHostnameZonePort,
  SweepClassification,
  SweepCounts,
  SweepCycle,
  SweepLedgerRow,
  SweepWrap,
} from "./custom-hostname-ports";

export type CustomHostnameSweepMode = "off" | "report";

/** `FILESTOR_CUSTOM_HOSTNAME_SWEEP`: `off` or `report` (default `report`).
 *  An unrecognized value is treated as `off`, with a warning. */
export function customHostnameSweepModeFromEnv(raw: string | undefined): { mode: CustomHostnameSweepMode; warning: string | null } {
  const value = raw?.trim().toLowerCase();
  if (!value || value === "report") return { mode: "report", warning: null };
  if (value === "off") return { mode: "off", warning: null };
  return { mode: "off", warning: `FILESTOR_CUSTOM_HOSTNAME_SWEEP=${raw} is not off|report; the custom-hostname sweep is off` };
}

/** Decision R5 caps and the batch sizes of section 6.2. */
export const CUSTOM_HOSTNAME_SWEEP_CAPS = Object.freeze({
  pagesPerRun: 20,
  perPage: 50,
  detailGetsPerRun: 100,
  retirementBatchesPerRun: 10,
  retirementBatchSize: 5_000,
  wrapBatchesPerRun: 50,
  countBatchSize: 5_000,
  danglingBatchSize: 1_000,
  linesPerRun: 500,
  emitBatchSize: 50,
  referencesShown: 5,
  referencesPerBranch: 6,
});
export type CustomHostnameSweepCaps = { -readonly [K in keyof typeof CUSTOM_HOSTNAME_SWEEP_CAPS]: number };

const EMIT_ORDER: SweepClassification[] = ["orphan_candidate", "unclassified", "unowned"];
const EMIT_KIND: Partial<Record<SweepClassification, string>> = {
  orphan_candidate: "candidate", unclassified: "unclassified", unowned: "unowned",
};

export type SweepLine = Record<string, unknown> & { event: string };

export type SweepRunSummary = {
  event: "custom_hostname_sweep.run";
  outcome: "ran" | "skippedConcurrent" | "targetUnavailable" | "failed";
  target: string | null;
  cycleId: number | null;
  nextPage: number | null;
  pages: number;
  listed: number;
  metadataSource: "list" | "detail" | null;
  owned: number;
  unowned: number;
  young: number;
  claimed: number;
  orphanCandidates: number;
  unclassified: number;
  gone: number;
  gaps: number;
  detailGets: number;
  budgetExhausted: boolean;
  cycle: "inProgress" | "finalizing" | "wrapped" | null;
  wrapPhase: SweepWrap["phase"] | null;
  danglingCount: number;
  emittedThisRun: number;
  durationMs: number;
  error?: string;
};

type Classified =
  | { kind: "row"; row: SweepLedgerRow; owned: boolean }
  | { kind: "claims"; base: Omit<SweepLedgerRow, "classification"> }
  | { kind: "budget" };

export class CustomHostnameReconciler {
  private stopped = false;
  private readonly now: () => number;
  private readonly elapsedNow: () => number;
  private readonly caps: CustomHostnameSweepCaps;
  private readonly graceMs: number;
  private readonly providerCallMs: number;
  private readonly log: (line: SweepLine) => void;

  constructor(private readonly deps: {
    mode: CustomHostnameSweepMode;
    provider: CustomHostnameZonePort | null;
    store: CustomHostnameSweepStorePort;
    singleton: CustomHostnameSingletonPort;
    /** Wall clock: stored timestamps and provider `created_at` ages. */
    now?: () => number;
    /** Clock for the run's `durationMs`; defaults to a monotonic source. */
    elapsedNow?: () => number;
    log?: (line: SweepLine) => void;
    caps?: Partial<CustomHostnameSweepCaps>;
    graceMs?: number;
    providerCallMs?: number;
  }) {
    this.now = deps.now ?? Date.now;
    this.elapsedNow = deps.elapsedNow ?? monotonicNow;
    this.caps = { ...CUSTOM_HOSTNAME_SWEEP_CAPS, ...deps.caps };
    this.graceMs = deps.graceMs ?? CUSTOM_HOSTNAME_GRACE_MS;
    this.providerCallMs = deps.providerCallMs ?? CUSTOM_DOMAIN_DEADLINES.providerCallMs;
    this.log = deps.log ?? ((line) => console.log("custom-hostname sweep", line));
  }

  /** Shutdown: a running report sweep makes no deletion and may be
   *  abandoned; it stops at its next step. */
  stop(): void {
    this.stopped = true;
  }

  /** One bounded run. Returns its summary (also logged), or null when the
   *  mode is off or no provider is configured. Never throws. */
  async runOnce(): Promise<SweepRunSummary | null> {
    const provider = this.deps.provider;
    if (this.deps.mode !== "report" || !provider || this.stopped) return null;
    const started = this.elapsedNow();
    const summary = emptySummary();
    let lock: { release(): Promise<void> } | null = null;
    try {
      lock = await this.deps.singleton.tryAcquire();
      if (!lock) {
        summary.outcome = "skippedConcurrent";
        return this.finish(summary, started);
      }

      // Step 3: the target, before any other state.
      let accountId: string | null = null;
      try {
        accountId = (await provider.zone({ timeoutMs: this.providerCallMs })).accountId;
      } catch {
        accountId = null;
      }
      if (!accountId) {
        summary.outcome = "targetUnavailable";
        return this.finish(summary, started);
      }
      const fingerprint = customHostnameTargetFingerprint({ ...provider.target, accountId });
      summary.target = fingerprint;
      const nowDate = () => new Date(this.now());
      const target = await this.deps.store.resolveTarget(fingerprint, nowDate());
      if (target.changed && target.previous) {
        this.log({ event: "custom_hostname_sweep.target_changed", level: "warn", previous: target.previous, target: fingerprint });
      }

      // Step 4: load; 4a: drain retirements.
      let cycle = await this.deps.store.loadCycle(fingerprint, nowDate());
      for (let batch = 0; batch < this.caps.retirementBatchesPerRun && !this.stopped; batch++) {
        if (await this.deps.store.retireBatch(this.caps.retirementBatchSize) === "idle") break;
      }

      // Steps 5-6: list and classify, unless finalization is in progress.
      if (!cycle.wrap) cycle = await this.listAndClassify(provider, fingerprint, cycle, summary);

      // Step 7: resumable finalization.
      if (cycle.wrap) cycle = await this.finalize(fingerprint, cycle, summary);

      // A run that published reports the cycle it wrapped (recorded at
      // publish); otherwise the cycle in progress.
      if (summary.cycle !== "wrapped") {
        this.describeCycle(summary, cycle);
        summary.cycle = cycle.wrap ? "finalizing" : "inProgress";
        summary.wrapPhase = cycle.wrap?.phase ?? null;
        summary.danglingCount = cycle.wrap?.danglingCount ?? 0;
      }
      return this.finish(summary, started);
    } catch (err) {
      summary.outcome = "failed";
      summary.error = err instanceof Error ? err.message : String(err);
      return this.finish(summary, started);
    } finally {
      if (lock) await lock.release().catch(() => {});
    }
  }

  private describeCycle(summary: SweepRunSummary, cycle: SweepCycle): void {
    summary.cycleId = cycle.cycleId;
    summary.nextPage = cycle.nextPage;
    summary.metadataSource = cycle.metadataSource;
    summary.gaps = cycle.gaps;
  }

  private finish(summary: SweepRunSummary, started: number): SweepRunSummary {
    summary.durationMs = this.elapsedNow() - started;
    this.log(summary);
    return summary;
  }

  // --- Steps 5-6 -------------------------------------------------------------

  private async listAndClassify(
    provider: CustomHostnameZonePort,
    fingerprint: string,
    initial: SweepCycle,
    summary: SweepRunSummary,
  ): Promise<SweepCycle> {
    let cycle = initial;
    const budget = { detailGets: 0 };
    for (let pages = 0; pages < this.caps.pagesPerRun && !cycle.wrap && !this.stopped; pages++) {
      let items: CustomHostnameState[];
      try {
        items = await provider.list(cycle.nextPage, this.caps.perPage, { timeoutMs: this.providerCallMs });
      } catch {
        // A listing failure ends the run; the continuation is kept.
        break;
      }
      summary.pages += 1;
      summary.listed += items.length;
      // 6a: skip objects this cycle already classified, wherever they moved.
      const known = await this.deps.store.classifiedObjectIds(fingerprint, cycle.cycleId, items.map((item) => item.id));
      const working = { ...cycle };
      const rows: SweepLedgerRow[] = [];
      const needClaims: Array<Omit<SweepLedgerRow, "classification">> = [];
      let complete = true;
      for (const item of items) {
        if (known.has(item.id)) continue;
        const classified = await this.classify(provider, item, working, budget, summary);
        if (classified.kind === "budget") {
          // 6d: the object has no ledger row; the next run classifies it first.
          complete = false;
          summary.budgetExhausted = true;
          break;
        }
        if (classified.kind === "claims") needClaims.push(classified.base);
        else rows.push(classified.row);
      }
      // 6f: one batched claims query per page.
      if (needClaims.length > 0) {
        const claims = await this.deps.store.claimsFor(needClaims.map((row) => row.objectId), needClaims.map((row) => row.hostname));
        for (const base of needClaims) {
          const claimed = claims.claimedIds.has(base.objectId) || claims.verifiedHostnames.has(base.hostname);
          rows.push({ ...base, classification: claimed ? "claimed" : "orphan_candidate" });
          if (claimed) summary.claimed += 1;
          else summary.orphanCandidates += 1;
        }
      }
      // 6g: record the page; advance only when every object has a row.
      const next: SweepCycle = complete
        ? {
            ...working,
            nextPage: working.nextPage + 1,
            wrap: items.length < this.caps.perPage
              ? { phase: "count", cursor: null, counts: {}, danglingCount: 0 }
              : null,
          }
        : working;
      await this.deps.store.recordPage(fingerprint, cycle.cycleId, rows, next);
      cycle = next;
      if (!complete) break;
    }
    summary.detailGets = budget.detailGets;
    return cycle;
  }

  private async classify(
    provider: CustomHostnameZonePort,
    item: CustomHostnameState,
    cycle: SweepCycle,
    budget: { detailGets: number },
    summary: SweepRunSummary,
  ): Promise<Classified> {
    const now = this.now();
    const base = (createdAt: Date | null, metadata: Record<string, unknown> | null) => ({
      objectId: item.id,
      hostname: item.hostname,
      providerCreatedAt: createdAt,
      metadataUserId: customHostnameMetadataUserId(metadata),
      classifiedAt: new Date(now),
    });
    const row = (classification: SweepClassification, createdAt: Date | null, metadata: Record<string, unknown> | null, owned: boolean): Classified => {
      if (classification === "unclassified") cycle.gaps += 1;
      const counter = SUMMARY_FIELD[classification];
      if (counter) summary[counter] += 1;
      return { kind: "row", row: { ...base(createdAt, metadata), classification }, owned };
    };

    let detail: CustomHostnameState | null = null;
    // One detail read, counted against C. A 404 is `gone`; any other failure
    // is `unclassified`.
    const readDetail = async (): Promise<"ok" | "gone" | "failed" | "budget"> => {
      if (budget.detailGets >= this.caps.detailGetsPerRun) return "budget";
      budget.detailGets += 1;
      try {
        detail = await provider.get(item.id, { timeoutMs: this.providerCallMs });
        return "ok";
      } catch (err) {
        return isCustomHostnameNotFound(err) ? "gone" : "failed";
      }
    };

    // 6b: ownership from list metadata, else one detail read.
    let metadata = item.customMetadata ?? null;
    if (!metadata) {
      const read = await readDetail();
      if (read === "budget") return { kind: "budget" };
      if (read === "gone") return row("gone", validProviderCreatedAt(item.createdAt, now), null, false);
      if (read === "failed") return row("unclassified", validProviderCreatedAt(item.createdAt, now), null, false);
      const fetched = detail as CustomHostnameState | null;
      if (fetched?.customMetadata) {
        metadata = fetched.customMetadata;
        // 6e: report field only.
        cycle.metadataSource = "detail";
      }
    }
    const createdFromList = validProviderCreatedAt(item.createdAt, now);
    const owned = customHostnameOwned(metadata);
    if (!owned) {
      const fetched = detail as CustomHostnameState | null;
      return row("unowned", createdFromList ?? validProviderCreatedAt(fetched?.createdAt, now), metadata, false);
    }
    summary.owned += 1;

    // 6c: age from list created_at, else the detail read's value (within C).
    let createdAt = createdFromList;
    if (!createdAt) {
      if (!detail) {
        const read = await readDetail();
        if (read === "budget") {
          summary.owned -= 1;
          return { kind: "budget" };
        }
        if (read === "gone") return row("gone", null, metadata, true);
        if (read === "failed") return row("unclassified", null, metadata, true);
      }
      const fetched = detail as CustomHostnameState | null;
      createdAt = validProviderCreatedAt(fetched?.createdAt, now);
    }
    // Missing or invalid: never "old".
    if (!createdAt) return row("unclassified", null, metadata, true);
    if (now - createdAt.getTime() < this.graceMs) return row("young", createdAt, metadata, true);
    return { kind: "claims", base: base(createdAt, metadata) };
  }

  // --- Step 7 ------------------------------------------------------------------

  private async finalize(fingerprint: string, initial: SweepCycle, summary: SweepRunSummary): Promise<SweepCycle> {
    let cycle = initial;
    let batches = 0;
    while (cycle.wrap && batches < this.caps.wrapBatchesPerRun && !this.stopped) {
      const wrap: SweepWrap = cycle.wrap;
      batches += 1;
      if (wrap.phase === "count") {
        const after = wrap.cursor && "classification" in wrap.cursor ? wrap.cursor : null;
        const keys = await this.deps.store.countBatch(fingerprint, cycle.cycleId, after, this.caps.countBatchSize);
        const counts: SweepCounts = { ...wrap.counts };
        for (const key of keys) counts[key.classification] = (counts[key.classification] ?? 0) + 1;
        const last = keys.at(-1);
        const next: SweepWrap = keys.length < this.caps.countBatchSize
          ? { ...wrap, phase: "dangling", cursor: null, counts }
          : { ...wrap, cursor: last ? { classification: last.classification, objectId: last.objectId } : wrap.cursor, counts };
        cycle = await this.persistWrap(fingerprint, cycle, next);
        continue;
      }

      if (wrap.phase === "dangling") {
        if (summary.emittedThisRun >= this.caps.linesPerRun) break;
        const after = wrap.cursor && "hostnameId" in wrap.cursor ? wrap.cursor : null;
        const batch = await this.deps.store.danglingBatch(fingerprint, cycle.cycleId, after, this.caps.danglingBatchSize);
        let lastExamined: { hostnameId: string; userId: string } | null = null;
        let lastEmitted: { hostnameId: string; userId: string } | null = null;
        let danglingCount = wrap.danglingCount;
        let budgetEnded = false;
        for (const profile of batch) {
          const dangling = profile.classification === null || profile.classification === "gone";
          if (dangling) {
            if (summary.emittedThisRun >= this.caps.linesPerRun) { budgetEnded = true; break; }
            this.log({
              event: "custom_hostname_sweep.detail",
              dedupKey: `${cycle.cycleId}:${profile.hostnameId}:dangling:${profile.userId}`,
              kind: "dangling",
              target: fingerprint,
              cycleId: cycle.cycleId,
              userId: profile.userId,
              customDomain: profile.customDomain,
              objectId: profile.hostnameId,
              reason: profile.classification === "gone" ? "gone" : "notSeen",
            });
            summary.emittedThisRun += 1;
            danglingCount += 1;
            lastEmitted = { hostnameId: profile.hostnameId, userId: profile.userId };
          }
          lastExamined = { hostnameId: profile.hostnameId, userId: profile.userId };
        }
        let next: SweepWrap;
        if (budgetEnded) {
          // The rest of the batch is examined again next run.
          next = { ...wrap, cursor: lastEmitted ?? wrap.cursor, danglingCount };
        } else if (batch.length < this.caps.danglingBatchSize) {
          next = { ...wrap, phase: "emit", cursor: { classification: EMIT_ORDER[0], objectId: "" }, danglingCount };
        } else {
          next = { ...wrap, cursor: lastExamined ?? wrap.cursor, danglingCount };
        }
        cycle = await this.persistWrap(fingerprint, cycle, next);
        if (budgetEnded) break;
        continue;
      }

      if (wrap.phase === "emit") {
        const remaining = this.caps.linesPerRun - summary.emittedThisRun;
        if (remaining <= 0) break;
        const cursor = wrap.cursor && "classification" in wrap.cursor ? wrap.cursor : { classification: EMIT_ORDER[0], objectId: "" };
        const limit = Math.min(this.caps.emitBatchSize, remaining);
        const rows = await this.deps.store.emitBatch(fingerprint, cycle.cycleId, cursor.classification, cursor.objectId, limit);
        const references = cursor.classification === "unowned" && rows.length > 0
          ? await this.deps.store.referencesFor(rows.map((row) => row.objectId), rows.map((row) => row.hostname), this.caps.referencesPerBranch)
          : [];
        for (const row of rows) {
          this.log(this.detailLine(fingerprint, cycle.cycleId, row, references));
          summary.emittedThisRun += 1;
        }
        let next: SweepWrap;
        if (rows.length < limit) {
          const following = EMIT_ORDER[EMIT_ORDER.indexOf(cursor.classification) + 1];
          next = following
            ? { ...wrap, cursor: { classification: following, objectId: "" } }
            : { ...wrap, phase: "publish", cursor: null };
        } else {
          next = { ...wrap, cursor: { classification: cursor.classification, objectId: rows[rows.length - 1].objectId } };
        }
        cycle = await this.persistWrap(fingerprint, cycle, next);
        continue;
      }

      // `publish`: until this commits, the previous lastWrapped stays the
      // published report.
      const wrapped = cycle;
      cycle = await this.deps.store.publish(fingerprint, cycle, new Date(this.now()));
      this.describeCycle(summary, wrapped);
      summary.danglingCount = wrap.danglingCount;
      summary.wrapPhase = "publish";
      summary.cycle = "wrapped";
    }
    return cycle;
  }

  private async persistWrap(fingerprint: string, cycle: SweepCycle, wrap: SweepWrap): Promise<SweepCycle> {
    const next = { ...cycle, wrap };
    await this.deps.store.saveCycle(fingerprint, next);
    return next;
  }

  private detailLine(
    fingerprint: string,
    cycleId: number,
    row: SweepLedgerRow,
    references: Array<{ objectId: string; userId: string; domain: string | null; verified: boolean; via: "storedId" | "verifiedHostname" }>,
  ): SweepLine {
    const kind = EMIT_KIND[row.classification] ?? row.classification;
    const ageSeconds = row.providerCreatedAt
      ? Math.max(0, Math.floor((this.now() - row.providerCreatedAt.getTime()) / 1000))
      : "unknown";
    const line: SweepLine = {
      event: "custom_hostname_sweep.detail",
      dedupKey: `${cycleId}:${row.objectId}:${kind}`,
      kind,
      target: fingerprint,
      cycleId,
      objectId: row.objectId,
      hostname: row.hostname,
      classification: row.classification,
      providerCreatedAt: row.providerCreatedAt?.toISOString() ?? null,
      ageSeconds,
    };
    if (row.classification !== "unowned") {
      line.metadataUserId = row.metadataUserId;
      return line;
    }
    // Decision R28: informational only. An empty value never makes removal
    // safe.
    const stored = references.filter((ref) => ref.via === "storedId" && ref.objectId === row.objectId);
    const verified = references.filter((ref) => ref.via === "verifiedHostname" && ref.objectId === row.hostname);
    const all = [...stored, ...verified];
    line.metadata = "none";
    line.referencedBy = all.slice(0, this.caps.referencesShown)
      .map((ref) => ({ userId: ref.userId, domain: ref.domain, verified: ref.verified, via: ref.via }));
    line.referencedCount = Math.min(all.length, this.caps.referencesPerBranch);
    // The stored-ID branch hit its per-object limit: more may exist.
    line.referencedTruncated = stored.length >= this.caps.referencesPerBranch || all.length > this.caps.referencesPerBranch;
    return line;
  }
}

const SUMMARY_FIELD: Partial<Record<SweepClassification, "unowned" | "young" | "claimed" | "orphanCandidates" | "unclassified" | "gone">> = {
  unowned: "unowned", young: "young", unclassified: "unclassified", gone: "gone",
};

function emptySummary(): SweepRunSummary {
  return {
    event: "custom_hostname_sweep.run",
    outcome: "ran",
    target: null,
    cycleId: null,
    nextPage: null,
    pages: 0,
    listed: 0,
    metadataSource: null,
    owned: 0,
    unowned: 0,
    young: 0,
    claimed: 0,
    orphanCandidates: 0,
    unclassified: 0,
    gone: 0,
    gaps: 0,
    detailGets: 0,
    budgetExhausted: false,
    cycle: null,
    wrapPhase: null,
    danglingCount: 0,
    emittedThisRun: 0,
    durationMs: 0,
  };
}

/** Section 6.6 scheduling: a boot run, then every `intervalMs` ± `jitter`.
 *  The timer is unref'd. Returns the stop function for shutdown. */
export function scheduleCustomHostnameSweep(
  reconciler: CustomHostnameReconciler,
  options: {
    runBoot: (work: () => Promise<unknown>) => void;
    intervalMs?: number;
    jitter?: number;
    random?: () => number;
  },
): () => void {
  const intervalMs = options.intervalMs ?? 15 * 60_000;
  const jitter = options.jitter ?? 0.1;
  const random = options.random ?? Math.random;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const arm = () => {
    if (stopped) return;
    const delay = Math.max(1_000, Math.round(intervalMs * (1 + (random() * 2 - 1) * jitter)));
    timer = setTimeout(() => {
      void reconciler.runOnce().finally(arm);
    }, delay);
    (timer as { unref?: () => void }).unref?.();
  };
  options.runBoot(() => reconciler.runOnce());
  arm();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    reconciler.stop();
  };
}
