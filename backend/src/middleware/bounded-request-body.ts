/** Monotonic milliseconds. Wall-clock steps never shorten or extend a read. */
export const monotonicMs = (): number => performance.now();

export interface BoundedBodyLimits {
  /** Largest accepted body in bytes, counted from the actual stream. */
  readonly maxBytes: number;
  /** Whole-body deadline in milliseconds, measured on `now`. */
  readonly deadlineMs: number;
  /** Monotonic clock; injectable for tests. Defaults to `performance.now()`. */
  readonly now?: () => number;
  /** Zero-byte chunks tolerated before the body is refused. */
  readonly maxEmptyChunks?: number;
}

const DEFAULT_MAX_EMPTY_CHUNKS = 64;

/** Release a reader without pulling from it and without waiting for the
 * producer's cancel callback, which may stall or throw. */
function release(reader: ReadableStreamDefaultReader<Uint8Array>, cancel: boolean) {
  if (cancel) { try { void reader.cancel().catch(() => {}); } catch { /* already released */ } }
  try { reader.releaseLock(); } catch { /* already released */ }
}

/** Cancel an unread body without acquiring it or awaiting its producer. */
export function discardRequestBody(body: ReadableStream<Uint8Array> | null) {
  try { if (body && !body.locked) void body.cancel().catch(() => {}); } catch { /* already released */ }
}

/** Read a request body chunk by chunk into a fixed buffer, or return `null`.
 *
 * The body is never buffered past `maxBytes`. The whole read is bounded twice:
 * a timer settles a producer that stalls without yielding, and the monotonic
 * clock is checked before and after every chunk, because a producer that keeps
 * yielding (for example zero-byte chunks) resolves each read as a microtask and
 * can starve timer callbacks indefinitely. Zero-byte chunks are additionally
 * capped. Request abort also ends the read. On every refusal the reader is
 * cancelled without awaiting the producer and its lock is released, so the
 * caller never waits on, and never retains, an unfinished stream. A declared
 * Content-Length over the bound, or a used, locked or aborted body, is refused
 * before any byte is read. */
export async function readBoundedRequestBody(request: Request, limits: BoundedBodyLimits): Promise<Uint8Array | null> {
  const now = limits.now ?? monotonicMs;
  const maxEmpty = limits.maxEmptyChunks ?? DEFAULT_MAX_EMPTY_CHUNKS;
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limits.maxBytes)) { discardRequestBody(request.body); return null; }
  if (!request.body || request.bodyUsed || request.body.locked || request.signal.aborted) return null;
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try { reader = request.body.getReader(); } catch { return null; }
  const deadline = now() + limits.deadlineMs;
  const bytes = new Uint8Array(limits.maxBytes);
  let size = 0, empty = 0, completed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const refused = Symbol('refused');
  const stop = new Promise<typeof refused>(resolve => {
    abort = () => resolve(refused);
    request.signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(abort, Math.max(0, limits.deadlineMs));
  });
  const expired = () => now() >= deadline || request.signal.aborted;
  try {
    // Race the whole loop once: racing each chunk against the same pending
    // promise would retain one reaction per chunk until it settles.
    const outcome = await Promise.race([(async () => {
      for (;;) {
        if (expired()) return refused;
        const next = await reader.read();
        if (expired()) return refused;
        if (next.done) { completed = true; return size; }
        if (!(next.value instanceof Uint8Array) || next.value.byteLength > limits.maxBytes - size) return refused;
        if (next.value.byteLength === 0 && ++empty > maxEmpty) return refused;
        bytes.set(next.value, size);
        size += next.value.byteLength;
      }
    })().catch(() => refused), stop]);
    if (outcome === refused) return null;
    if (length !== null && Number(length) !== size) return null;
    return bytes.slice(0, size);
  } finally {
    clearTimeout(timer);
    if (abort) request.signal.removeEventListener('abort', abort);
    release(reader, !completed);
  }
}
