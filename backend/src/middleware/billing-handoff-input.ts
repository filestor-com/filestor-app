import { ReadInputError } from './principal-read-auth';

const MAX_BYTES = 1024;
const DEADLINE_MS = 2000;
const invalid = () => new ReadInputError('INVALID_BODY');
// A single JSON string member permits escaped spelling, but never lets
// JSON.parse discard duplicate keys or a schema normalizer strip selectors.
const STRING = '"(?:[^"\\\\\\x00-\\x1f]|\\\\(?:["\\\\/bfnrt]|u[0-9a-fA-F]{4}))*"';
const ONE_MEMBER = new RegExp(`^[ \\t\\r\\n]*\\{[ \\t\\r\\n]*(${STRING})[ \\t\\r\\n]*:[ \\t\\r\\n]*(${STRING})[ \\t\\r\\n]*\\}[ \\t\\r\\n]*$`);

/** Only called after same-policy primary/scope/role admission. The fixed
 * buffer bounds retained bytes independently of a caller's length claim. */
export async function readBillingCheckoutBody(request: Request): Promise<{ plan: 'individual' | 'team' }> {
  const media = request.headers.get('content-type');
  const encoding = request.headers.get('content-encoding');
  const length = request.headers.get('content-length');
  if (!media || !/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/i.test(media)
    || (encoding !== null && encoding.toLowerCase() !== 'identity')
    || (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES))
    || !request.body || request.bodyUsed || request.body.locked || request.signal.aborted) throw invalid();

  const deadline = performance.now() + DEADLINE_MS;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BYTES);
  let size = 0;
  let completed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const stop = new Promise<never>((_, reject) => {
    abort = () => reject(invalid());
    request.signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(abort, DEADLINE_MS);
  });
  try {
    // Race the whole loop once. Racing every chunk against the same pending
    // deadline would retain one Promise reaction per chunk until it settles.
    await Promise.race([(async () => {
      while (true) {
        // Zero-byte producers can starve timer callbacks with microtasks.
        if (performance.now() >= deadline || request.signal.aborted) throw invalid();
        const next = await reader.read();
        if (performance.now() >= deadline || request.signal.aborted) throw invalid();
        if (next.done) { completed = true; return; }
        if (!(next.value instanceof Uint8Array) || next.value.byteLength > MAX_BYTES - size) throw invalid();
        bytes.set(next.value, size);
        size += next.value.byteLength;
      }
    })(), stop]);
    if (size === 0 || (length !== null && Number(length) !== size) || request.signal.aborted) throw invalid();
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, size));
    const match = ONE_MEMBER.exec(source);
    if (!match || JSON.parse(match[1]) !== 'plan') throw invalid();
    const plan: unknown = JSON.parse(match[2]);
    if (plan !== 'individual' && plan !== 'team') throw invalid();
    return { plan };
  } catch {
    throw invalid();
  } finally {
    clearTimeout(timer);
    if (abort) request.signal.removeEventListener('abort', abort);
    // Neither a stalled producer nor failed cancellation can delay refusal.
    if (!completed) { try { void reader.cancel().catch(() => {}); } catch {} }
    try { reader.releaseLock(); } catch {}
  }
}
