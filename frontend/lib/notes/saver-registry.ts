// Registry that lets a path-mutating op (move/rename/delete) make sure a
// note's edits are safely on disk BEFORE the server moves its bytes.
//
// Tracked, keyed by the note's CURRENT storage path:
//  - `savers`: a mounted editor's "flush any debounced edit and await it" fn.
//  - `inFlight`: the promises of saves that have already fired. These are kept
//    here (not only in the component) so a save started by an editor's
//    unmount-flush — e.g. when you switch away from a tab and immediately move
//    it from the sidebar — is still awaited even though that editor is gone.
//  - `drafts`: unsaved edit revisions, which survive editor unmounts.
//  - `writeTails`, `deletions`: per-path write serialization and paused paths.
//
// Without this, the editor's unmount flush could write stale bytes back to the
// pre-move path (recreating it / losing the edit) and the move could copy
// before the latest save landed.
//
// All of it belongs to one signed-in identity (docs/design/ui-refresh.md
// Appendix A, Identity): a `NoteSaverScope`. A change of user or workspace
// discards the current scope and starts a fresh one. Editors and workflows
// capture the scope they started under (`noteSaverScope()`), and every
// closure the scope hands out (a release, a finish, an unregister) acts on
// that scope only — so a stale flush, release or rename finish of the
// previous identity can never cancel, drop, retarget or save a draft of the
// next one, and a discarded scope admits no write at all.

import { identityEpoch, isCurrentIdentityEpoch } from "../identity-epoch";

/** Resolves to `true` if the save succeeded, `false` if it errored. */
type SaveResult = Promise<boolean>;

export interface RegisteredSaver {
  /** Persist any debounced edit and await it; resolves whether it succeeded. */
  flush: () => SaveResult;
  /** Drop any debounced edit WITHOUT saving (used to stop a stale write-back
   *  to a path that's being moved out from under the editor). */
  cancel: () => void;
}

export type NoteDraft = { text: string | undefined };

const matches = (candidate: string, path: string) =>
  candidate === path || candidate.startsWith(`${path}/`);

/** One identity's savers, drafts and writes. */
export class NoteSaverScope {
  private readonly savers = new Map<string, RegisteredSaver>();
  private readonly inFlight = new Map<string, Set<SaveResult>>();
  private readonly writeTails = new Map<string, SaveResult>();
  private readonly drafts = new Map<string, NoteDraft>();
  private readonly deletions = new Set<readonly string[]>();
  private discarded = false;

  /** False once the identity this scope belonged to has been replaced. */
  get live(): boolean {
    return !this.discarded;
  }

  /** Identity is the edit revision; it survives editor unmounts. */
  rememberDraft(path: string, text?: string): NoteDraft {
    const draft = { text: text ?? this.drafts.get(path)?.text };
    if (!this.discarded) this.drafts.set(path, draft);
    return draft;
  }

  getDraft(path: string): NoteDraft | undefined {
    return this.drafts.get(path);
  }

  hasDrafts(path: string): boolean {
    return [...this.drafts.keys()].some((candidate) => matches(candidate, path));
  }

  hasMountedSaver(path: string): boolean {
    return this.savers.has(path);
  }

  acknowledgeDraft(path: string, draft: NoteDraft | undefined): boolean {
    if (!draft || this.drafts.get(path) !== draft) return false;
    this.drafts.delete(path);
    return true;
  }

  /** Serialize writes even when an editor unmounts and another opens its
   *  path. A discarded scope starts no write, queued or new. */
  enqueue(path: string, write: () => SaveResult): SaveResult {
    if (this.discarded) return Promise.resolve(false);
    if ([...this.deletions].some((paths) => paths.some((p) => matches(path, p)))) {
      return Promise.resolve(false);
    }
    const guarded = () => (this.discarded ? Promise.resolve(false) : write());
    const previous = this.writeTails.get(path);
    const result = previous ? previous.then(guarded, guarded) : guarded();
    this.writeTails.set(path, result);
    void result.then(() => {
      if (this.writeTails.get(path) === result) this.writeTails.delete(path);
    });
    return result;
  }

  /** Stop new writes and drain admitted writes before deleting remote bytes.
   * The returned release must run in finally. Only confirmed deletions discard
   * drafts; failures leave them available for an explicit retry. */
  async pauseForDeletion(paths: readonly string[]): Promise<(deleted: readonly string[]) => void> {
    const scope = [...paths];
    this.deletions.add(scope);
    const cancelPending = () => {
      for (const [path, saver] of this.savers) {
        if (scope.some((p) => matches(path, p))) saver.cancel();
      }
    };
    cancelPending();
    await Promise.all([...this.writeTails]
      .filter(([path]) => scope.some((p) => matches(path, p)))
      .map(([, save]) => save.catch(() => false)));
    return (deleted) => {
      // Also cancel edits scheduled while the request was pending.
      cancelPending();
      for (const path of this.drafts.keys()) {
        if (deleted.some((p) => matches(path, p))) this.drafts.delete(path);
      }
      this.deletions.delete(scope);
    };
  }

  /** Preserve edits made during a rename/move, while retiring replaced drafts. */
  async pauseForPathChange(source: string, destination: string) {
    if ([...this.deletions].some((paths) => paths.some((path) =>
      [source, destination].some((candidate) => matches(candidate, path) || matches(path, candidate))))) {
      throw new Error("A file operation is already in progress for this path");
    }
    const release = await this.pauseForDeletion([source, destination]);
    return (succeeded: boolean) => {
      const pending = succeeded
        ? [...this.drafts].filter(([path]) => matches(path, source))
        : [];
      release(succeeded ? [source, destination] : []);
      for (const [path, draft] of pending) {
        this.drafts.set(`${destination}${path.slice(source.length)}`, draft);
      }
    };
  }

  /** Register a mounted editor's saver under `path`; returns an unregister. */
  register(path: string, saver: RegisteredSaver): () => void {
    if (this.discarded) return () => {};
    this.savers.set(path, saver);
    return () => {
      // Only delete if still ours — guards against a remount registering a
      // new saver before the old effect's cleanup runs.
      if (this.savers.get(path) === saver) this.savers.delete(path);
    };
  }

  /** Record an in-flight save for `path` so it stays awaitable past unmount. */
  track(path: string, save: SaveResult): void {
    if (this.discarded) return;
    let set = this.inFlight.get(path);
    if (!set) {
      set = new Set();
      this.inFlight.set(path, set);
    }
    set.add(save);
    void save.finally(() => {
      const current = this.inFlight.get(path);
      if (!current) return;
      current.delete(save);
      if (current.size === 0) this.inFlight.delete(path);
    });
  }

  /**
   * Flush + await every pending and in-flight save for `path` and its subtree
   * (including saves from already-unmounted editors). Resolves to `false` if
   * ANY of those saves failed, so the caller can abort a destructive
   * follow-up (a move) rather than silently lose the edit. Resolves to `true`
   * when there's nothing pending.
   */
  async flush(path: string): Promise<boolean> {
    // Fire any debounced edits in mounted editors first (these record
    // themselves into `inFlight` as they go), then await everything in flight.
    const flushResults = await Promise.all(
      [...this.savers]
        .filter(([p]) => matches(p, path))
        .map(([, saver]) => saver.flush().catch(() => false)),
    );
    const inFlightResults = await Promise.all(
      [...this.inFlight]
        .filter(([p]) => matches(p, path))
        .flatMap(([, set]) => [...set].map((save) => save.catch(() => false))),
    );
    // A failed unmount write may already have left the in-flight set. Its
    // draft still needs an explicit retry; moving persisted bytes would lose
    // that edit.
    const hasUnsavedDraft = [...this.drafts.keys()].some((p) => matches(p, path));
    return [...flushResults, ...inFlightResults].every(Boolean) && !hasUnsavedDraft;
  }

  /**
   * Before a workspace switch (docs/design/ui-refresh.md § 4.2): fire every
   * mounted editor's debounced edit, then wait for every save in flight or
   * queued, whatever its path. Resolves to the paths whose drafts are still
   * unsaved — a failed save keeps its draft — so the switch can stop and say
   * which notes, rather than reload over them. Empty when everything saved.
   */
  async flushAll(): Promise<string[]> {
    await Promise.all([...this.savers.values()].map((saver) => saver.flush().catch(() => false)));
    await Promise.all([...this.inFlight.values()].flatMap((set) => [...set].map((save) => save.catch(() => false))));
    await Promise.all([...this.writeTails.values()].map((save) => save.catch(() => false)));
    return [...this.drafts.keys()];
  }

  /** Drop any debounced (not-yet-fired) edit in mounted editors for `path`
   *  and its subtree, and its drafts. */
  cancel(path: string): void {
    for (const [p, saver] of this.savers) {
      if (matches(p, path)) saver.cancel();
    }
    for (const p of this.drafts.keys()) {
      if (matches(p, path)) this.drafts.delete(p);
    }
  }

  /** Drop every debounced edit unsaved and forget everything; no write starts
   *  from this scope again. */
  discard(): void {
    this.discarded = true;
    for (const saver of this.savers.values()) saver.cancel();
    this.clear();
  }

  /** Test-only reset of this scope's state. */
  clear(): void {
    this.savers.clear();
    this.inFlight.clear();
    this.writeTails.clear();
    this.drafts.clear();
    this.deletions.clear();
  }
}

let current = new NoteSaverScope();

/** The signed-in identity's scope. Editors and workflows that span awaits
 *  capture it once, at mount or at their start, and use only it. */
export function noteSaverScope(): NoteSaverScope {
  return current;
}

/**
 * The signed-in user or workspace changed (Appendix A, Identity): drop every
 * debounced edit without saving it and start a fresh scope. The previous
 * identity's unsaved drafts are discarded — never loaded into or saved by the
 * next identity's editor — and every closure still holding the old scope
 * acts on it alone.
 */
export function discardNoteSavesForIdentityChange(): void {
  current.discard();
  current = new NoteSaverScope();
}

// The functions below act on the current scope, for callers that run
// synchronously (no await between capture and use).

export function rememberNoteDraft(path: string, text?: string): NoteDraft {
  return current.rememberDraft(path, text);
}

export function getNoteDraft(path: string): NoteDraft | undefined {
  return current.getDraft(path);
}

export function hasNoteDrafts(path: string): boolean {
  return current.hasDrafts(path);
}

export function hasMountedNoteSaver(path: string): boolean {
  return current.hasMountedSaver(path);
}

export function acknowledgeNoteDraft(path: string, draft: NoteDraft | undefined): boolean {
  return current.acknowledgeDraft(path, draft);
}

/** `epoch` is the identity generation the write belongs to: one queued for a
 *  replaced identity never starts. */
export function enqueueNoteSave(path: string, write: () => SaveResult, epoch: number = identityEpoch()): SaveResult {
  if (!isCurrentIdentityEpoch(epoch)) return Promise.resolve(false);
  return current.enqueue(path, () => (isCurrentIdentityEpoch(epoch) ? write() : Promise.resolve(false)));
}

export function pauseNoteSaversForDeletion(paths: readonly string[]) {
  return current.pauseForDeletion(paths);
}

export function pauseNoteSaversForPathChange(source: string, destination: string) {
  return current.pauseForPathChange(source, destination);
}

export function registerNoteSaver(path: string, saver: RegisteredSaver): () => void {
  return current.register(path, saver);
}

export function trackSave(path: string, save: SaveResult): void {
  current.track(path, save);
}

export function flushNoteSavers(path: string): Promise<boolean> {
  return current.flush(path);
}

export function cancelNoteSavers(path: string): void {
  current.cancel(path);
}

/** Test-only: drop all registrations + tracked saves of the current scope. */
export function __resetNoteSavers(): void {
  current.clear();
}
