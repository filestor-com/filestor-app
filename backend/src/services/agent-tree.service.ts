import type { Root } from "../types";
import { AgentOfflineError } from "./agent-registry.service";
import { AGENT_LIST_MAX_ENTRIES, canonicalAgentPath } from "./agent-storage.service";
import type { AgentConnection, AgentResponse } from "./agent-ports";

type AgentTreeNode = NonNullable<AgentResponse["entries"]>[number];

export interface AgentTreeEntry {
  entry: AgentTreeNode;
  absolutePath: string;
  logicalPath: string;
}

/** Depth-first walk shared by the search and notes indexers. A failed list
 * response skips only that subtree, matching their previous best-effort
 * traversal behavior. */
export async function* walkAgentTree(
  connection: AgentConnection,
  root: Root,
): AsyncGenerator<AgentTreeEntry> {
  if (!root.agentId || !root.agentRootPath) return;
  if (!connection.isOnline(root.agentId)) throw new AgentOfflineError(root.agentId);
  const rootPath = canonicalAgentPath(root.agentRootPath);
  yield* walkDirectory(root.agentId, rootPath);

  async function* walkDirectory(
    agentId: string,
    absolutePath: string,
  ): AsyncGenerator<AgentTreeEntry> {
    const response = await connection.call(agentId, { op: "list", root: rootPath, path: absolutePath });
    // A refused listing, including the agent's too_large, skips only this
    // subtree; so does an older agent's response over the cap (FIX-78).
    if (!response.ok || (response.entries?.length ?? 0) > AGENT_LIST_MAX_ENTRIES) return;
    for (const entry of response.entries ?? []) {
      const childAbsolutePath = absolutePath === "/"
        ? `/${entry.name}`
        : `${absolutePath}/${entry.name}`;
      yield {
        entry,
        absolutePath: childAbsolutePath,
        logicalPath: `agent://${root.agentId}${childAbsolutePath}`,
      };
      if (entry.type === "directory") {
        yield* walkDirectory(agentId, childAbsolutePath);
      }
    }
  }
}

/** Best-effort bounded text read used by both indexers. */
export async function readAgentText(
  connection: AgentConnection,
  root: Root,
  absolutePath: string,
  maxBytes: number,
  timeoutMs: number,
): Promise<string | null> {
  if (!root.agentId || !root.agentRootPath) return null;
  try {
    const response = await connection.call(
      root.agentId,
      { op: "read", root: canonicalAgentPath(root.agentRootPath), path: absolutePath, offset: 0, length: maxBytes },
      { timeoutMs },
    );
    try {
      if (!response.ok || !response.binary) return null;
      return Buffer.from(response.binary).toString("utf-8");
    } finally {
      response.release?.();
    }
  } catch {
    return null;
  }
}
