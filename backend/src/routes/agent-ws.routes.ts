import { createAgentCredentialRateLimiter } from "../middleware/agent-credential-rate-limit";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { Elysia, t } from "elysia";
import type { AgentService } from "../services/agent.service";
import {
  registerAgent,
  unregisterAgent,
  handleAgentTextFrame,
  handleAgentBinaryFrame,
  startAgentReauthTicker,
  AgentCapError,
} from "../services/agent-registry.service";

const WS_TICKET_TTL_MS = 60_000;
/** Ceiling on outstanding tickets across every agent. Each agent holds at
 *  most one (see {@link issueWsTicket}), so reaching it means this many
 *  distinct authenticated agents asked for a ticket within one TTL window. A
 *  further issue is refused (503) rather than evicting another agent's live
 *  ticket. */
const MAX_OUTSTANDING_WS_TICKETS = 10_000;
type WsAgentAuth = { id: string; organizationId: string };
type WsTicketEntry = { id: string; organizationId: string; expiresAt: number };
// Insertion order is expiry order: every ticket gets the same TTL from
// Date.now() at issue, and a re-issue deletes the agent's previous entry
// before appending, so the oldest entry is first in iteration order.
const wsTickets = new Map<string, WsTicketEntry>();
// Agent id -> its single outstanding ticket.
const wsTicketByAgent = new Map<string, string>();

// Per-connection authenticated agent identity, resolved from the WS ticket in
// open() and read back in message()/close(). Those handlers MUST NOT read
// ws.data.query.id: on the modern ticket flow the URL is /agent?ticket=...
// with no `id` param, so query.id is undefined — frames would route to
// `undefined` (dropping every RPC response) and close() would call
// unregisterAgent(undefined) (leaking the registry entry). Keyed by the
// underlying Bun socket (ws.raw), the same instance across open/message/close.
const socketAgentIds = new WeakMap<object, string>();

// The socket that currently owns each agent id. On reconnect/restart,
// registerAgent() force-closes the old socket and registers the new one under
// the same id; the old socket's close() fires AFTER that and would otherwise
// unregister the fresh connection. close() consults this map so only the
// current socket tears down the registry entry.
const currentSocketForAgent = new Map<string, object>();

function deleteWsTicket(ticket: string, entry: WsTicketEntry | undefined): void {
  wsTickets.delete(ticket);
  if (entry && wsTicketByAgent.get(entry.id) === ticket) wsTicketByAgent.delete(entry.id);
}

/** Drop expired tickets from the front of the map. Insertion order is expiry
 *  order (see {@link wsTickets}), so this stops at the first live ticket and
 *  visits each ticket at most once over its lifetime — amortized O(1) per
 *  issue, not a full scan. `consumeWsTicket`/`peekWsTicket` evict the ticket
 *  they are handed; this reclaims tickets that were never redeemed (crash,
 *  network drop) without a timer. */
function sweepExpiredWsTickets(now: number): void {
  for (const [ticket, entry] of wsTickets) {
    if (entry.expiresAt > now) return;
    deleteWsTicket(ticket, entry);
  }
}

/** Issue a one-time WebSocket ticket. An agent holds at most one outstanding
 *  ticket — issuing replaces and invalidates its previous one — so the map is
 *  bounded by the number of distinct agents, not by request volume. Returns
 *  null when {@link MAX_OUTSTANDING_WS_TICKETS} agents already hold live
 *  tickets. */
function issueWsTicket(agentId: string, organizationId: string): string | null {
  const now = Date.now();
  sweepExpiredWsTickets(now);
  const previous = wsTicketByAgent.get(agentId);
  if (previous !== undefined) deleteWsTicket(previous, wsTickets.get(previous));
  if (wsTickets.size >= MAX_OUTSTANDING_WS_TICKETS) return null;
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const ticket = Buffer.from(bytes).toString("base64url");
  wsTickets.set(ticket, { id: agentId, organizationId, expiresAt: now + WS_TICKET_TTL_MS });
  wsTicketByAgent.set(agentId, ticket);
  return ticket;
}

function consumeWsTicket(ticket: string | undefined): WsAgentAuth | null {
  if (!ticket) return null;
  const entry = wsTickets.get(ticket);
  deleteWsTicket(ticket, entry);
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return { id: entry.id, organizationId: entry.organizationId };
}

function peekWsTicket(ticket: string | undefined): WsAgentAuth | null {
  if (!ticket) return null;
  const entry = wsTickets.get(ticket);
  if (!entry || entry.expiresAt <= Date.now()) {
    deleteWsTicket(ticket, entry);
    return null;
  }
  return { id: entry.id, organizationId: entry.organizationId };
}

export function createAgentWebSocketRoutes(
  agentService: AgentService,
  // Optional override for the per-socket re-auth interval. Production uses
  // the default (60s); tests pass a short value (e.g. 50ms) to assert the
  // ticker actually disconnects revoked agents without waiting a full
  // minute per test case.
  reauthIntervalMs?: number,
) {
  const rateLimitCredentials = createAgentCredentialRateLimiter();
  return new Elysia()
    .post("/api/agents/ws-ticket", async ({ request, set }) => {
      const limited = rateLimitCredentials(request);
      if (limited) return limited;
      const id = request.headers.get("x-agent-id");
      const secret = request.headers.get("x-agent-secret");
      if (!id || !secret) {
        set.status = 401;
        return { error: "Unauthorized" };
      }
      const auth = await agentService.authenticate(id, secret);
      if (!auth) {
        set.status = 401;
        return { error: "Unauthorized" };
      }
      const ticket = issueWsTicket(auth.id, auth.organizationId);
      if (ticket === null) {
        set.status = 503;
        set.headers["retry-after"] = String(WS_TICKET_TTL_MS / 1000);
        return { error: "Too many outstanding agent tickets" };
      }
      return { ticket, expiresInSeconds: WS_TICKET_TTL_MS / 1000 };
    }, apiTokenUnavailable)
    .ws("/agent", { ...apiTokenUnavailable,
    // Agents authenticate only with a short-lived ticket from
    // POST /api/agents/ws-ticket. A long-lived secret in the URL would land
    // in proxy and CDN access logs, so the query never carries one.
    query: t.Object({
      ticket: t.Optional(t.String()),
    }),
    beforeHandle({ query, set }) {
      const auth = peekWsTicket(query.ticket);
      if (!auth) {
        set.status = 401;
        return new Response("Unauthorized", { status: 401 });
      }
    },
    async open(ws) {
      const auth = consumeWsTicket(ws.data.query.ticket);
      if (!auth) {
        ws.close(1008, "unauthorized");
        return;
      }
      const id = auth.id;
      try {
        registerAgent(id, auth.organizationId, {
          send: (data) => {
            if (typeof data === "string") ws.send(data);
            // Must be a Buffer: Elysia's ws.send JSON-stringifies any other
            // object (a bare Uint8Array arrives as the text `{"0":…}`), so
            // write bodies would never reach the agent as a binary frame.
            else {
              const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
              ws.send(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
            }
          },
          close: (code, reason) => ws.close(code, reason),
        });
      } catch (e) {
        if (e instanceof AgentCapError) {
          // registerAgent already closed the socket — just log and exit the handler.
          return;
        }
        throw e;
      }
      // Registration succeeded — record the ticket-derived identity for
      // message()/close(). Done synchronously (before the first await) so a
      // hello frame racing the async open() handler still resolves to this
      // agent, and only AFTER a successful register so an AgentCapError close
      // can't unregister a pre-existing connection for the same id. Claim
      // ownership of the id for this socket so a superseded socket's later
      // close() won't evict us.
      socketAgentIds.set(ws.raw, id);
      currentSocketForAgent.set(id, ws.raw);
      await agentService.touchLastSeen(id);
      // Re-verify the agent's active state periodically. Without this an admin
      // who revokes an agent — but where the revoke path didn't (or couldn't)
      // kick the live socket — would leave a credentialed connection open
      // until it naturally drops. The WS ticket avoids retaining or
      // retransmitting the long-lived agent secret on the socket URL.
      startAgentReauthTicker(
        id,
        async () => (await agentService.isConnectionAllowed(id)) !== null,
        reauthIntervalMs,
      );
    },
    message(ws, message) {
      const id = socketAgentIds.get(ws.raw);
      if (id === undefined) return;
      // Elysia/Bun delivers text frames as pre-parsed JSON OBJECTS (not
      // strings), so we cover three cases:
      //   1. typeof string  — plain text frame, never JSON-parsed
      //   2. Uint8Array / ArrayBuffer — binary frame (read body)
      //   3. object — Elysia already parsed the JSON for us; re-serialise so
      //      handleAgentTextFrame (which expects a raw string) can JSON-parse
      //      it back with the same code path used in tests.
      if (typeof message === "string") {
        handleAgentTextFrame(id, message);
      } else if (message instanceof Uint8Array) {
        handleAgentBinaryFrame(id, message);
      } else if (message instanceof ArrayBuffer) {
        handleAgentBinaryFrame(id, new Uint8Array(message));
      } else if (message && typeof message === "object") {
        handleAgentTextFrame(id, JSON.stringify(message));
      }
    },
    close(ws) {
      const id = socketAgentIds.get(ws.raw);
      socketAgentIds.delete(ws.raw);
      if (id === undefined) return;
      // Only tear down if this socket is still the agent's current connection.
      // A superseded socket (replaced by a reconnect) closes later and must
      // NOT evict the fresh connection that now owns this id.
      if (currentSocketForAgent.get(id) !== ws.raw) return;
      currentSocketForAgent.delete(id);
      unregisterAgent(id, "socket closed");
      void agentService.touchLastSeen(id);
    },
  });
}

export const __forTests = {
  resetWsTickets() {
    wsTickets.clear();
    wsTicketByAgent.clear();
  },
  ticketCount() {
    return wsTickets.size;
  },
  maxOutstandingTickets: MAX_OUTSTANDING_WS_TICKETS,
  issueWsTicket,
  consumeWsTicket,
  seedExpiredTicket(ticket: string) {
    wsTickets.set(ticket, { id: "stale-agent", organizationId: "stale-org", expiresAt: Date.now() - 1 });
  },
};
