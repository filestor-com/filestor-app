// The backend's shutdown order (docs/design/backend-shutdown.md, refining
// publishing-custom-hostname-reconciliation.md section 6.5, decision R23).
// A guarded delete holds its hostname lock on a pooled connection across its
// provider calls, so the database must close only after the drain. In-flight
// HTTP requests wait beside the drain under the same deadline.

/** One shared deadline for in-flight requests and background tasks. It covers
 *  an in-flight guarded delete: its delete plus the confirming read, each at
 *  most 10 s (R23). */
export const SHUTDOWN_DRAIN_MS = 30_000;
/** Force-closing leftover connections, then closing the database. */
export const SHUTDOWN_CLOSE_MS = 5_000;
/** The whole shutdown. The orchestrator's stop grace must exceed it
 *  (`stop_grace_period: 40s` in the compose files). */
export const SHUTDOWN_BUDGET_MS = SHUTDOWN_DRAIN_MS + SHUTDOWN_CLOSE_MS;
/** How often the in-flight request count is re-read while waiting. */
export const SHUTDOWN_POLL_MS = 25;

/** The listening HTTP app, as the shutdown sees it. */
export interface HttpShutdown {
  /** Stop listening (new connections are refused) and let in-flight requests
   *  finish. Stays pending while WebSockets are open. */
  stop(): Promise<unknown>;
  /** In-flight HTTP requests, excluding WebSockets. */
  inFlight(): number;
  /** Close every remaining connection, WebSockets included. */
  forceClose(): Promise<unknown>;
}

/** The structural slice of a listening Elysia app on Bun that the shutdown
 *  needs (no Elysia import). */
export interface StoppableApp {
  stop(closeActiveConnections?: boolean): Promise<unknown>;
  server: { pendingRequests: number; stop(closeActiveConnections?: boolean): Promise<unknown> } | null;
}

/** Elysia's `app.stop()` is Bun's graceful `server.stop(false)`: it stops
 *  listening and resolves once every connection, WebSockets included, has
 *  closed. The Bun server is captured now, because Elysia clears `app.server`
 *  only after that graceful stop resolves. */
export function httpShutdownFor(app: StoppableApp): HttpShutdown {
  const server = app.server;
  return {
    stop: () => app.stop(),
    inFlight: () => server?.pendingRequests ?? 0,
    forceClose: async () => { await server?.stop(true); },
  };
}

export interface ShutdownClock {
  /** Milliseconds on a monotonic scale; only differences are used. */
  now(): number;
  sleep(ms: number): Promise<void>;
}

// Monotonic (MED-592): a wall-clock step during shutdown can neither
// cut the drain short nor stretch it past the orchestrator's stop grace.
const realClock: ShutdownClock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface ShutdownReport {
  /** Requests still in flight at the deadline, then force-closed. */
  requestsCut: number;
  /** Background tasks still pending when the database closed; null if the
   *  drain itself failed. */
  tasksRemaining: number | null;
  databaseClosed: boolean;
  elapsedMs: number;
}

type DrainResult = { completed: boolean; remaining: number };
type ShutdownLog = Pick<Console, "error" | "warn" | "log">;

export async function runShutdownSequence(steps: {
  /** 1. No provider delete starts after shutdown begins. */
  closeDeletions: () => void;
  /** 2. A running report sweep makes no deletion and may be abandoned. */
  stopSweep: () => void;
  /** 2b. Board jobs: close admission and stop claiming new slices. */
  stopJobs?: () => void;
  /** 3. Stop listening; in-flight requests get the shared deadline. */
  app: HttpShutdown;
  /** 4. Background tasks, including inline cleanups, get the shared deadline. */
  drain: (options: { timeoutMs: number }) => Promise<DrainResult>;
  /** 4b. After the drain deadline: abort job slices that are still running. */
  abortJobs?: () => void;
  /** 5. Only after the drain, so a hostname lock outlives its provider call. */
  closeDatabase: () => Promise<void>;
  log?: ShutdownLog;
  clock?: ShutdownClock;
  /** Test overrides of the two deadlines. */
  drainMs?: number;
  closeMs?: number;
}): Promise<ShutdownReport> {
  const log = steps.log ?? console;
  const clock = steps.clock ?? realClock;
  const drainMs = steps.drainMs ?? SHUTDOWN_DRAIN_MS;
  const start = clock.now();
  const deadline = start + drainMs;
  const left = (until: number) => Math.max(0, until - clock.now());

  guard(log, "Failed to close provider deletions:", steps.closeDeletions);
  guard(log, "Failed to stop the custom-hostname sweep:", steps.stopSweep);
  if (steps.stopJobs) guard(log, "Failed to stop board jobs:", steps.stopJobs);

  // A synchronous throw and an asynchronous rejection are both logged here,
  // so neither escapes as an unhandled rejection and the sequence goes on.
  let stopped = false;
  let stopping: Promise<unknown>;
  try {
    stopping = Promise.resolve(steps.app.stop());
  } catch (error) {
    stopping = Promise.reject(error);
  }
  // Settles only on a successful stop: after a failure the wait below keeps
  // polling on the clock instead of spinning on a settled promise.
  const graceful = stopping.then(
    () => { stopped = true; },
    (error: unknown) => {
      log.error("Failed to stop app cleanly:", error);
      return new Promise<void>(() => {});
    },
  );

  // Requests and background tasks are independent: they wait side by side.
  const waitForRequests = async () => {
    while (!stopped && inFlight(steps.app, log) > 0) {
      const remaining = left(deadline);
      if (remaining <= 0) return;
      await Promise.race([graceful, clock.sleep(Math.min(SHUTDOWN_POLL_MS, remaining))]);
    }
  };
  await Promise.all([waitForRequests(), drainSafely(steps.drain, left(deadline), log)]);
  // A request that finished after the first drain may have registered a task
  // (an inline cleanup, say); it gets what is left of the same deadline.
  const drained = await drainSafely(steps.drain, left(deadline), log);
  const requestsCut = stopped ? 0 : inFlight(steps.app, log);
  if (drained && !drained.completed) {
    log.warn(`Stopping with ${drained.remaining} background task(s) still pending after the ${drainMs}ms shutdown drain`);
  }
  if (requestsCut > 0) log.warn(`Cutting ${requestsCut} in-flight request(s) at the ${drainMs}ms shutdown deadline`);

  if (steps.abortJobs) guard(log, "Failed to abort board job slices:", steps.abortJobs);
  const closeDeadline = clock.now() + (steps.closeMs ?? SHUTDOWN_CLOSE_MS);
  // Open WebSockets keep a graceful stop pending; close whatever is left.
  if (!stopped) {
    const forced = await bounded(() => steps.app.forceClose(), left(closeDeadline), clock);
    if (forced !== "done") log.error(`Failed to force-close connections (${forced})`);
  }
  const closed = await bounded(steps.closeDatabase, left(closeDeadline), clock);
  if (closed !== "done") log.error(`Failed to close the database (${closed})`);

  const report: ShutdownReport = {
    requestsCut,
    tasksRemaining: drained ? drained.remaining : null,
    databaseClosed: closed === "done",
    elapsedMs: clock.now() - start,
  };
  log.log(`Shutdown complete: ${JSON.stringify(report)}`);
  return report;
}

function guard(log: ShutdownLog, message: string, step: () => void): void {
  try {
    step();
  } catch (error) {
    log.error(message, error);
  }
}

function inFlight(app: HttpShutdown, log: ShutdownLog): number {
  try {
    return app.inFlight();
  } catch (error) {
    log.error("Failed to read in-flight requests:", error);
    return 0;
  }
}

async function drainSafely(
  drain: (options: { timeoutMs: number }) => Promise<DrainResult>,
  timeoutMs: number,
  log: ShutdownLog,
): Promise<DrainResult | null> {
  try {
    return await drain({ timeoutMs });
  } catch (error) {
    log.error("Failed to drain background tasks:", error);
    return null;
  }
}

/** Runs `work` for at most `ms`. Never throws. */
async function bounded(work: () => Promise<unknown>, ms: number, clock: ShutdownClock): Promise<string> {
  let running: Promise<string>;
  try {
    running = Promise.resolve(work()).then(() => "done", (error: unknown) => `error: ${String(error)}`);
  } catch (error) {
    return `error: ${String(error)}`;
  }
  return Promise.race([running, clock.sleep(ms).then(() => `timeout after ${ms}ms`)]);
}
