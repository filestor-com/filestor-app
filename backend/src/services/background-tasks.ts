type BackgroundTaskOptions = { retries?: number };

type BackgroundDrainOptions = { timeoutMs?: number };

export type BackgroundDrainResult = {
  completed: boolean;
  remaining: number;
};

export class BackgroundTaskRegistry {
  private pending = new Set<Promise<void>>();

  run(label: string, work: () => Promise<unknown>, options: BackgroundTaskOptions = {}): Promise<void> {
    const task = (async () => {
      let attempt = 0;
      while (true) {
        try {
          await work();
          return;
        } catch (error) {
          if (attempt >= (options.retries ?? 0)) {
            console.error("Background task failed", { label, attempts: attempt + 1, error });
            return;
          }
          attempt += 1;
        }
      }
    })();
    this.pending.add(task);
    void task.finally(() => this.pending.delete(task));
    return task;
  }

  async drain(options: BackgroundDrainOptions = {}): Promise<BackgroundDrainResult> {
    // Monotonic (MED-592): the shutdown drain must not end early or overrun
    // when the wall clock steps.
    const deadline = options.timeoutMs === undefined
      ? Number.POSITIVE_INFINITY
      : performance.now() + Math.max(0, options.timeoutMs);

    while (this.pending.size > 0) {
      const batch = Promise.allSettled([...this.pending]);
      if (!Number.isFinite(deadline)) {
        await batch;
        continue;
      }

      const remainingMs = deadline - performance.now();
      if (remainingMs <= 0) {
        return { completed: false, remaining: this.pending.size };
      }

      const batchCompleted = await new Promise<boolean>((resolve) => {
        const timeout = setTimeout(() => resolve(false), remainingMs);
        void batch.then(() => {
          clearTimeout(timeout);
          resolve(true);
        });
      });
      if (!batchCompleted) {
        return { completed: false, remaining: this.pending.size };
      }
    }

    return { completed: true, remaining: 0 };
  }

  get size(): number {
    return this.pending.size;
  }
}

export const backgroundTasks = new BackgroundTaskRegistry();
