import { websocket } from "elysia/ws";

// The only WebSocket route is /agent. Its largest binary reply is a full
// read plus the length byte and request ID (security-agent-tagged-read-bodies.md).
const MAX_TAGGED_READ_BYTES = 32 * 1024 * 1024 + 1 + 64;
const MAX_TEXT_BYTES = 16 * 1024 * 1024;

// Elysia types its exported dispatcher with a vendored ServerWebSocket
// (different cork signature). At listen() Bun supplies the actual socket.
const dispatch = websocket.message as unknown as NonNullable<Bun.WebSocketHandler<unknown>["message"]>;

export const agentWebSocketOptions = {
  maxPayloadLength: MAX_TAGGED_READ_BYTES,
  message(ws, message) {
    // Bun has one cap for both frame types. Preserve its former text limit
    // here, before Elysia parses JSON and invokes the route's parse hooks.
    if (typeof message === "string" && Buffer.byteLength(message) > MAX_TEXT_BYTES) {
      ws.close(1009, "Agent text message too large");
      return;
    }
    return dispatch(ws, message);
  },
} satisfies Bun.WebSocketHandler<unknown>;
