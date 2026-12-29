// In-memory registry of currently-connected agent WebSockets.
// Tracks pending JSON-RPC calls and routes responses back to their callers.
import { effectiveReleaseChannel, releaseChannelError } from "../utils/agent-release-input";

const MAX_PENDING_PER_AGENT = 256;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_BINARY_PAYLOAD = 32 * 1024 * 1024; // 32MB cap per single read

// Connection caps. Defaults are conservative; override via env for larger fleets.
const MAX_GLOBAL_AGENTS = Number(process.env.FILESTOR_MAX_AGENTS ?? 10_000);
const MAX_AGENTS_PER_ORG = Number(process.env.FILESTOR_MAX_AGENTS_PER_ORG ?? 1_000);

// Memory budgets for file bodies (SEC-08). Per-RPC caps alone let 256
// pending 32 MiB reads per agent pin gigabytes in this process and in the
// agent.
//  - Body calls (reads, and writes that carry a body) per agent run at most
//    MAX_BODY_CALLS_PER_AGENT at a time; the agent bounds its own reads to
//    the same number.
//  - Read bytes announced by a header are reserved against one process-wide
//    budget and held until the caller releases the body (see
//    AgentResponse.release), so a slow or stalled HTTP consumer keeps its
//    bytes counted instead of escaping the budget.
// Over either limit the call fails fast with AgentBusyError (503).
//
// A typo'd limit (`256MB`, `Infinity`) must not silently disable the limit:
// Number() would yield NaN/Infinity and every `>` comparison would be false.
// So the value must be a positive safe integer, or startup fails.
export function parsePositiveIntEnv(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const trimmed = value.trim();
  const parsed = Number(trimmed);
  if (!/^[0-9]+$/.test(trimmed) || !Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer, got ${JSON.stringify(value)}`);
  }
  return parsed;
}
const MAX_BODY_CALLS_PER_AGENT = parsePositiveIntEnv(
  "FILESTOR_AGENT_MAX_BODY_CALLS", process.env.FILESTOR_AGENT_MAX_BODY_CALLS, 8);
const READ_BUFFER_BUDGET_BYTES = parsePositiveIntEnv(
  "FILESTOR_AGENT_READ_BUFFER_BYTES", process.env.FILESTOR_AGENT_READ_BUFFER_BYTES, 256 * 1024 * 1024);

let reservedReadBytes = 0;

/** Thrown when an agent call would exceed a body budget. Mapped to 503 with
 *  Retry-After in services/errors.ts. */
export class AgentBusyError extends Error {
  constructor(message = "Agent is busy; retry shortly") {
    super(message);
    this.name = "AgentBusyError";
  }
}

interface PendingCall {
  resolve: (value: AgentResponse) => void;
  reject: (err: Error) => void;
  /** Reserve `bytes` of the process-wide read budget for this call's body.
   *  False when the budget can't fit it. The reservation is freed when the
   *  call fails, or handed to the resolved response's `release`. */
  reserveReadBytes: (bytes: number) => boolean;
  /** Announced size of the `read` body (set when the JSON header arrives).
   *  The body arrives as ONE request-id-tagged binary frame of exactly this
   *  many payload bytes (see {@link decodeTaggedAgentBody}). */
  expectedSize?: number;
  /** Snapshot of the JSON header so we can resolve with `{ ok, size, ... }` once the body arrives. */
  pendingResponse?: AgentResponse;
  timer: ReturnType<typeof setTimeout>;
}

export interface AgentRequest {
  op: "list" | "stat" | "read" | "write" | "mkdir" | "rename" | "delete";
  /** The backend root (absolute agent-host path, canonical) this request
   *  was authorized against. The agent confines the operation to it, so
   *  `path` and `to` must lie inside it (SEC-14). */
  root: string;
  path: string;
  to?: string;
  offset?: number;
  length?: number;
  /** When true with op=write, agent creates with O_EXCL (fail if exists). */
  exclusive?: boolean;
  /** When true with a body-less op=write, agent empties the file in place
   *  (O_TRUNC, creating if missing) instead of the O_EXCL "New file". */
  truncate?: boolean;
}

export interface AgentResponse {
  id: string;
  ok: boolean;
  /** The agent's OS error text. Log-only: never sent to a client (MED-666). */
  error?: string;
  /** Failure class from the agent's closed set: "not_found" (fs.ErrNotExist)
   *  or "exists" (fs.ErrExist). Absent for any other failure; an unknown
   *  value is treated as absent. */
  code?: string;
  op?: string;
  entries?: Array<{
    name: string;
    type: "file" | "directory" | "symlink";
    size: number;
    mtime: number;
    mimeType?: string | null;
  }>;
  entry?: {
    name: string;
    type: "file" | "directory" | "symlink";
    size: number;
    mtime: number;
    mimeType?: string | null;
  };
  size?: number;
  binary?: Uint8Array;
  /** Present on a read resolved with a body: releases the body's bytes from
   *  the read budget. Call it once the body has been consumed (or will not
   *  be), and only after dropping every reference to it; idempotent. There
   *  is deliberately no expiry: the bytes stay charged for exactly as long
   *  as a consumer can still hold them. Consumers that may stall bound
   *  themselves (leasedBodyStream's stall deadline). */
  release?: () => void;
}

interface AgentSocket {
  send(data: string | ArrayBufferLike | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

interface RegisteredAgent {
  organizationId: string;
  socket: AgentSocket;
  pending: Map<string, PendingCall>;
  /** Pending body calls (reads and body-carrying writes); see MAX_BODY_CALLS_PER_AGENT. */
  bodyCalls: number;
  /**
   * Periodic re-authentication timer. Closes the socket if the agent's
   * credentials become invalid after the handshake (revocation, secret
   * rotation, direct DB modification). Cleared on disconnect.
   */
  reauthTimer?: ReturnType<typeof setInterval>;
  /** FIX-81: the agent sends one hello per connection; any later hello on
   *  the same connection is dropped instead of becoming another write. */
  helloSeen?: boolean;
}

/**
 * How often to re-check that an open agent socket is still authorized.
 * 60s is a deliberate balance: long enough to keep DB load trivial even
 * with hundreds of connected agents, short enough that a revoked secret
 * is on a one-minute fuse rather than "until the socket happens to drop."
 * Tests override via FILESTOR_AGENT_REAUTH_INTERVAL_MS.
 */
const REAUTH_INTERVAL_MS = Number(process.env.FILESTOR_AGENT_REAUTH_INTERVAL_MS ?? 60_000);

const agents = new Map<string, RegisteredAgent>();

export function isAgentOnline(agentId: string): boolean {
  return agents.has(agentId);
}

export class AgentCapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentCapError";
  }
}

/** The socket closed before a pending operation replied. The internal
 * close reason cannot tell the caller whether a write reached disk. */
export class AgentDisconnectedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "AgentDisconnectedError";
  }
}

/** Thrown when a file op is requested for an agent that isn't connected. */
export class AgentOfflineError extends Error {
  constructor(agentId: string) {
    super(`Agent ${agentId} is not connected`);
    this.name = "AgentOfflineError";
  }
}

function countByOrg(organizationId: string): number {
  let n = 0;
  for (const entry of agents.values()) {
    if (entry.organizationId === organizationId) n++;
  }
  return n;
}

export function registerAgent(agentId: string, organizationId: string, socket: AgentSocket): void {
  const existing = agents.get(agentId);
  if (existing) {
    // The replaced connection's timers are its own (FIX-82): left running,
    // its reauth ticker kept validating, and could kick, the new
    // connection, one more ticker per reconnect.
    if (existing.reauthTimer) clearInterval(existing.reauthTimer);
    existing.socket.close(1000, "replaced");
    for (const call of existing.pending.values()) {
      clearTimeout(call.timer);
      call.reject(new AgentDisconnectedError("agent reconnected"));
    }
    // Removing the previous entry frees its slot before we count caps below.
    agents.delete(agentId);
  }

  if (agents.size >= MAX_GLOBAL_AGENTS) {
    socket.close(1013, "server agent cap reached");
    throw new AgentCapError("global agent connection cap reached");
  }
  if (countByOrg(organizationId) >= MAX_AGENTS_PER_ORG) {
    socket.close(1013, "org agent cap reached");
    throw new AgentCapError("organization agent connection cap reached");
  }

  agents.set(agentId, { organizationId, socket, pending: new Map(), bodyCalls: 0 });
}

export function unregisterAgent(agentId: string, reason = "disconnected"): void {
  const entry = agents.get(agentId);
  if (!entry) return;
  if (entry.reauthTimer) clearInterval(entry.reauthTimer);
  for (const call of entry.pending.values()) {
    clearTimeout(call.timer);
    call.reject(new AgentDisconnectedError(reason));
  }
  agents.delete(agentId);
}

/**
 * Start a periodic re-authentication tick for an open agent socket. The
 * `validator` closure typically wraps `agentService.authenticate(id, secret)`
 * — closing over the handshake-time secret so we don't have to store it
 * anywhere else. A `false` return (revoked / row deleted / secret rotated)
 * forcibly closes the socket via `kickAgent`. Transient errors (DB blip)
 * are logged and skipped so they don't disconnect healthy agents.
 *
 * Returns a stop fn so callers — primarily tests — can cancel the ticker
 * without waiting for natural disconnect.
 */
export function startAgentReauthTicker(
  agentId: string,
  validator: () => Promise<boolean>,
  intervalMs: number = REAUTH_INTERVAL_MS,
): () => void {
  const entry = agents.get(agentId);
  if (!entry) return () => {};
  if (entry.reauthTimer) clearInterval(entry.reauthTimer);
  const timer = setInterval(async () => {
    // The ticker belongs to this connection (FIX-82): once its entry is gone
    // or replaced by a newer connection, it stops instead of validating, or
    // kicking, someone else's socket.
    if (agents.get(agentId) !== entry) {
      clearInterval(timer);
      return;
    }
    try {
      const ok = await validator();
      // A replacement while the check ran doesn't make the new socket's fate
      // this connection's verdict.
      if (!ok && agents.get(agentId) === entry) kickAgent(agentId, "reauth failed");
    } catch (err) {
      console.warn(
        `[agent-registry] reauth check threw for ${agentId}: ${(err as Error).message} — leaving socket open until next tick`,
      );
    }
  }, intervalMs);
  entry.reauthTimer = timer;
  return () => clearInterval(timer);
}

/** Forces an agent off the WS, e.g. on agent delete. */
export function kickAgent(agentId: string, reason = "revoked"): void {
  const entry = agents.get(agentId);
  if (!entry) return;
  try {
    entry.socket.close(4401, reason);
  } catch {
    // ignore — we'll still unregister below
  }
  unregisterAgent(agentId, reason);
}

type HelloMessage = {
  type: "hello";
  version: string;
  os: string;
  arch: string;
  /** The agent's own update policy (SEC-18b), reported for display. */
  updateChannel?: unknown;
  autoUpdate?: unknown;
};

export type HelloInfo = {
  version: string;
  os: string;
  arch: string;
  updateChannel: string | null;
  autoUpdate: boolean | null;
};

/** A reported channel is kept only in the stored release-channel form
 *  (utils/agent-release-input.ts); anything else is recorded as unknown. */
function reportedChannel(value: unknown): string | null {
  return typeof value === "string" && value === effectiveReleaseChannel(value) && releaseChannelError(value) === null
    ? value
    : null;
}

/** A hello's version: semver characters, as releases are numbered. */
const HELLO_VERSION = /^[0-9A-Za-z.+-]{1,64}$/;
/** A hello's os and arch: Go's GOOS/GOARCH spelling. */
const HELLO_PLATFORM = /^[a-z0-9]{1,32}$/;

function isHelloField(value: unknown, shape: RegExp): value is string {
  return typeof value === "string" && shape.test(value);
}

type HelloHandler = (agentId: string, info: HelloInfo) => void | Promise<void>;
let helloHandler: HelloHandler | null = null;

export function setHelloHandler(handler: HelloHandler): void {
  helloHandler = handler;
}

export function handleAgentTextFrame(agentId: string, raw: string): void {
  let msg: AgentResponse & Partial<HelloMessage>;
  try {
    msg = JSON.parse(raw) as AgentResponse & Partial<HelloMessage>;
  } catch {
    return;
  }

  // Unsolicited hello from the agent. Process this BEFORE the registry
  // lookup — agents send hello immediately after WS connect, which races
  // the async `open()` handler's `registerAgent()` call. If we required the
  // entry to exist first, hello frames would be silently dropped during the
  // milliseconds between socket-open and registration.
  if (msg.type === "hello") {
    // FIX-81 (docs/design/fix-81-agent-hello-bounds.md): at most one hello
    // per connection reaches the handler, and only with bounded fields.
    const current = agents.get(agentId);
    if (current?.helloSeen) return;
    if (!isHelloField(msg.version, HELLO_VERSION) || !isHelloField(msg.os, HELLO_PLATFORM) || !isHelloField(msg.arch, HELLO_PLATFORM)) return;
    if (current) current.helloSeen = true;
    const handled = helloHandler?.(agentId, {
      version: msg.version,
      os: msg.os,
      arch: msg.arch,
      updateChannel: reportedChannel(msg.updateChannel),
      autoUpdate: typeof msg.autoUpdate === "boolean" ? msg.autoUpdate : null,
    });
    void Promise.resolve(handled).catch((err) => {
      console.warn(`[agent-registry] recording hello from agent ${agentId} failed`, err);
    });
    return;
  }

  const entry = agents.get(agentId);
  if (!entry) return;
  if (!msg.id) return;

  const call = entry.pending.get(msg.id);
  if (!call) return;

  // `read` with non-zero size announces a body: hold the call open until the
  // binary frame tagged with this call's id arrives.
  if (msg.ok && msg.op === "read" && typeof msg.size === "number" && msg.size > 0) {
    if (msg.size > MAX_BINARY_PAYLOAD) {
      clearTimeout(call.timer);
      entry.pending.delete(msg.id);
      call.reject(new Error("agent response too large"));
      return;
    }
    if (!call.reserveReadBytes(msg.size)) {
      call.reject(new AgentBusyError("Agent read buffer budget exhausted; retry shortly"));
      return;
    }
    call.expectedSize = msg.size;
    call.pendingResponse = msg;
    return;
  }

  clearTimeout(call.timer);
  entry.pending.delete(msg.id);
  // An empty file's read header omits `size` (the agent's omitempty on 0)
  // and no body frame follows; resolve with an empty body rather than none.
  if (msg.ok && msg.op === "read") {
    call.resolve({ ...msg, size: 0, binary: new Uint8Array(0) });
    return;
  }
  call.resolve(msg);
}

/** Longest request id a tagged body frame may carry. callAgent issues UUIDs
 *  (36 bytes); the Go agent enforces the same bound (maxTaggedIDLen). */
const MAX_TAGGED_ID_BYTES = 64;

/**
 * Agent → server body frame layout (agent/cmd/filestor-agent/rpcconn.go):
 *
 *   [1 byte: id length n] [n bytes: request id, ASCII] [payload]
 *
 * The agent answers requests on concurrent goroutines, so the header and
 * body frames of different reads can interleave on the wire. Matching a body
 * by arrival order could hand one caller another request's bytes (SEC-16);
 * the tag binds every body to its own call. Returns null for a malformed frame.
 * The payload is a view into `frame`, not a copy.
 */
export function decodeTaggedAgentBody(frame: Uint8Array): { id: string; payload: Uint8Array } | null {
  if (frame.byteLength < 1) return null;
  const n = frame[0]!;
  if (n === 0 || n > MAX_TAGGED_ID_BYTES || frame.byteLength < 1 + n) return null;
  const idBytes = frame.subarray(1, 1 + n);
  for (const b of idBytes) if (b < 0x21 || b > 0x7e) return null;
  return { id: new TextDecoder().decode(idBytes), payload: frame.subarray(1 + n) };
}

/** Inverse of {@link decodeTaggedAgentBody}. Production frames come from the
 *  Go agent; this exists for fake agents in tests. */
export function encodeTaggedAgentBody(id: string, payload: Uint8Array): Uint8Array {
  const idBytes = new TextEncoder().encode(id);
  if (idBytes.byteLength === 0 || idBytes.byteLength > MAX_TAGGED_ID_BYTES) {
    throw new Error("request id length out of range for a tagged body frame");
  }
  const frame = new Uint8Array(1 + idBytes.byteLength + payload.byteLength);
  frame[0] = idBytes.byteLength;
  frame.set(idBytes, 1);
  frame.set(payload, 1 + idBytes.byteLength);
  return frame;
}

export function handleAgentBinaryFrame(agentId: string, data: Uint8Array): void {
  const entry = agents.get(agentId);
  if (!entry) return;

  // Untagged or malformed frames are dropped: a body is only ever routed to
  // the call its tag names.
  const decoded = decodeTaggedAgentBody(data);
  if (!decoded) return;
  const { id, payload } = decoded;
  const call = entry.pending.get(id);
  if (!call) return; // timed out, or already settled

  clearTimeout(call.timer);
  entry.pending.delete(id);
  // The body must follow its own header and match the announced size exactly
  // (it is always sent as one frame). Anything else fails the call closed.
  if (call.expectedSize === undefined) {
    call.reject(new Error("agent sent a body before its read header"));
    return;
  }
  if (payload.byteLength !== call.expectedSize) {
    call.reject(new Error("agent body size did not match the announced size"));
    return;
  }
  const header = call.pendingResponse ?? { id, ok: true };
  call.resolve({ ...header, binary: payload });
}

export async function callAgent(
  agentId: string,
  req: AgentRequest,
  options: { timeoutMs?: number; body?: Uint8Array } = {},
): Promise<AgentResponse> {
  const entry = agents.get(agentId);
  if (!entry) throw new AgentOfflineError(agentId);
  if (entry.pending.size >= MAX_PENDING_PER_AGENT) {
    throw new AgentBusyError("Agent has too many pending requests");
  }
  const bodyCall = req.op === "read" || options.body !== undefined;
  if (bodyCall && entry.bodyCalls >= MAX_BODY_CALLS_PER_AGENT) {
    throw new AgentBusyError("Agent has too many file transfers in progress; retry shortly");
  }
  const id = crypto.randomUUID();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise<AgentResponse>((resolve, reject) => {
    // Every way a call ends — response, rejection, timeout, unregister —
    // goes through settle() exactly once, so the body-call slot is always
    // returned and the read reservation is either freed or handed over.
    let settled = false;
    let reserved = 0;
    const freeReservation = () => {
      reservedReadBytes -= reserved;
      reserved = 0;
    };
    const settle = (): boolean => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      entry.pending.delete(id);
      if (bodyCall) entry.bodyCalls--;
      return true;
    };
    const call: PendingCall = {
      resolve: (value) => {
        if (!settle()) return;
        if (reserved > 0 && value.binary) {
          // The body's bytes stay counted until the consumer releases them.
          resolve({ ...value, release: freeReservation });
          return;
        }
        freeReservation();
        resolve(value);
      },
      reject: (err) => {
        if (!settle()) return;
        freeReservation();
        reject(err);
      },
      reserveReadBytes: (bytes) => {
        if (reservedReadBytes + bytes > READ_BUFFER_BUDGET_BYTES) return false;
        reservedReadBytes += bytes;
        reserved += bytes;
        return true;
      },
      timer: setTimeout(() => call.reject(new Error("Agent request timeout")), timeoutMs),
    };
    const timer = call.timer;
    if (bodyCall) entry.bodyCalls++;
    entry.pending.set(id, call);

    // The agent handles the request under the same deadline, so work this
    // side has timed out (and whose body-call slot it has reused) stops on
    // the agent too rather than accumulating behind slow reads.
    entry.socket.send(JSON.stringify({ id, timeoutMs, ...req }));
    if (options.body) {
      entry.socket.send(options.body);
    }
  });
}

// For tests only.
export function _resetAgentRegistry(): void {
  for (const id of agents.keys()) {
    unregisterAgent(id, "reset");
  }
}

export const __forTests = {
  agentCount: () => agents.size,
  agentCountForOrg: (organizationId: string) => countByOrg(organizationId),
  reservedReadBytes: () => reservedReadBytes,
  bodyCallsFor: (agentId: string) => agents.get(agentId)?.bodyCalls,
  maxBodyCallsPerAgent: MAX_BODY_CALLS_PER_AGENT,
  readBufferBudgetBytes: READ_BUFFER_BUDGET_BYTES,
};
