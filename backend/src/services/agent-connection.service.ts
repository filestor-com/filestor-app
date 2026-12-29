// AgentConnection implementation over the in-memory agent registry
// (M4). This is the only non-transport module that may import the
// registry's callAgent/isAgentOnline/kickAgent — RPC and lifecycle
// consumers depend on the port instead.
import {
  callAgent,
  isAgentOnline,
  kickAgent,
  type AgentRequest,
  type AgentResponse,
} from "./agent-registry.service";
import type { AgentConnection } from "./agent-ports";

export class RegistryAgentConnection implements AgentConnection {
  call(
    agentId: string,
    req: AgentRequest,
    options: { timeoutMs?: number; body?: Uint8Array } = {},
  ): Promise<AgentResponse> {
    return callAgent(agentId, req, options);
  }

  isOnline(agentId: string): boolean {
    return isAgentOnline(agentId);
  }

  kick(agentId: string, reason?: string): void {
    kickAgent(agentId, reason);
  }
}
