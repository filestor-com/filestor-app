/**
 * The workspace switch's drain (docs/design/ui-refresh.md § 4.2, Workspace
 * switcher; Appendix A, Workspace switch). Before the active workspace
 * changes, every file mutation, upload and note-attachment workflow under way
 * finishes (or, for uploads, is cancelled on request), and no new one starts.
 *
 * - `trackWorkspaceWork` wraps one request or workflow already under way. It
 *   is never refused, so the later steps of a workflow that started before
 *   the switch (create, then write; copy, then insert) still run.
 * - `startWorkspaceWork` begins new work: it is refused with
 *   `WorkspaceSwitchingError` while a switch drains, then tracked.
 * - A multi-entry operation calls `assertWorkspaceNotDraining()` before each
 *   entry, so it stops between entries.
 * - `beginWorkspaceDrain()` closes the gate; its `settled()` resolves once
 *   nothing is tracked — and nothing new was tracked by the time a macrotask
 *   has passed, so a workflow's next step, which starts in the previous
 *   step's continuation, is waited for too.
 *
 * Note saves are not tracked here: the switch flushes them through the
 * saver registry (`lib/notes/saver-registry.ts`) once this has settled, so
 * edits an attachment inserted are saved as well.
 *
 * Pure module state: no React, no data access.
 */

export type WorkspaceWorkKind = "write" | "upload" | "attachment";

/** Refused because the workspace is switching. */
export class WorkspaceSwitchingError extends Error {
  constructor() {
    super("Not started: the workspace is switching.");
    this.name = "WorkspaceSwitchingError";
  }
}

export interface WorkspaceWorkSnapshot {
  /** True while a switch drains: new work is refused. */
  readonly draining: boolean;
  readonly writes: number;
  readonly uploads: number;
  readonly attachments: number;
}

interface TrackedWork {
  readonly kind: WorkspaceWorkKind;
  readonly controller: AbortController;
  readonly done: Promise<unknown>;
}

const tracked = new Set<TrackedWork>();
const listeners = new Set<() => void>();
let currentDrain: object | null = null;
let snapshot: WorkspaceWorkSnapshot = { draining: false, writes: 0, uploads: 0, attachments: 0 };

function publish() {
  let writes = 0;
  let uploads = 0;
  let attachments = 0;
  for (const work of tracked) {
    if (work.kind === "write") writes += 1;
    else if (work.kind === "upload") uploads += 1;
    else attachments += 1;
  }
  snapshot = { draining: currentDrain !== null, writes, uploads, attachments };
  for (const listener of [...listeners]) listener();
}

/** What is under way; a stable object between changes (for
 *  `useSyncExternalStore`). */
export function workspaceWorkSnapshot(): WorkspaceWorkSnapshot {
  return snapshot;
}

export function subscribeWorkspaceWork(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function isWorkspaceDraining(): boolean {
  return currentDrain !== null;
}

/** For the start of new work and between the entries of a multi-entry
 *  operation: throws while a switch drains. */
export function assertWorkspaceNotDraining(): void {
  if (currentDrain !== null) throw new WorkspaceSwitchingError();
}

/** Tracks one request or workflow under way until it settles. `run` gets a
 *  signal that `cancelUploads()` aborts for `upload` work. */
export function trackWorkspaceWork<T>(kind: WorkspaceWorkKind, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let result: Promise<T>;
  try {
    result = run(controller.signal);
  } catch (error) {
    return Promise.reject(error);
  }
  const work: TrackedWork = { kind, controller, done: result.then(() => undefined, () => undefined) };
  tracked.add(work);
  publish();
  void work.done.then(() => {
    tracked.delete(work);
    publish();
  });
  return result;
}

/** Starts new work: refused while a switch drains, then tracked. */
export function startWorkspaceWork<T>(kind: WorkspaceWorkKind, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (currentDrain !== null) return Promise.reject(new WorkspaceSwitchingError());
  return trackWorkspaceWork(kind, run);
}

export interface WorkspaceDrain {
  /** Resolves once no tracked work is left (failures included). */
  settled(): Promise<void>;
  /** Aborts every upload under way; the drain then settles without them. */
  cancelUploads(): void;
  /** Reopens the gate (the switch failed or stopped). A release from a
   *  drain that has already been replaced does nothing. */
  release(): void;
}

const nextMacrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Closes the gate for one switch. Only one drain runs at a time. */
export function beginWorkspaceDrain(): WorkspaceDrain {
  if (currentDrain !== null) throw new Error("A workspace switch is already draining.");
  const token = {};
  currentDrain = token;
  publish();
  return {
    async settled() {
      for (;;) {
        while (tracked.size > 0) await Promise.all([...tracked].map((work) => work.done));
        await nextMacrotask();
        if (tracked.size === 0) return;
      }
    },
    cancelUploads() {
      for (const work of tracked) if (work.kind === "upload") work.controller.abort();
    },
    release() {
      if (currentDrain !== token) return;
      currentDrain = null;
      publish();
    },
  };
}

/** Test-only: forget all tracked work and reopen the gate. */
export function __resetWorkspaceDrain(): void {
  tracked.clear();
  currentDrain = null;
  publish();
}
