import type { ApiArea, ApiField } from "./types";

const agentId: ApiField = { name: "id", type: "string", required: true, description: "The agent's ID." };

export const agentsArea: ApiArea = {
  slug: "agents",
  title: "Agents",
  blurb: "The Filestor agents that serve folders on your own machines.",
  intro:
    "A Filestor agent is a program on one of your machines that serves a folder as a storage root. Downloads go straight from " +
    "the machine through its Cloudflare Tunnel hostname. Any member can list the workspace's agents; creating, deleting and " +
    "changing them needs an admin or owner and approval in the app.",
  prefixes: ["/api/agents"],
  groups: [
    {
      id: "agents",
      title: "Agents",
      intro:
        "Tokens can't be given `agents:manage` yet, so for now only listing works with a token. The other endpoints are listed " +
        "for when it becomes available. Secrets the API returns, the enrollment token and the tunnel key, are shown once and " +
        "can't be read again.",
      endpoints: [
        {
          id: "list-agents", method: "GET", path: "/api/agents", title: "List agents", scopes: ["agents:read"],
          summary: "Lists the workspace's agents, with whether each is online and what it last reported about itself.",
          response: "200 with `Agent[]`.",
        },
        {
          id: "create-agent", method: "POST", path: "/api/agents", title: "Create an agent", scopes: ["agents:manage"], approval: true,
          summary:
            "Registers a new agent and its tunnel. Set up the agent on your machine with the enrollment token, and its tunnel " +
            "with the tunnel key.",
          body: [
            { name: "name", type: "string", required: true, description: "A name to recognize it by. Surrounding spaces are trimmed; it can't be blank." },
            { name: "tunnelHostname", type: "string", required: true, description: "The agent's Cloudflare Tunnel hostname, e.g. `agent-1.example.com`. A leading `https://` and trailing slashes are removed. It must be a DNS name of at least two labels, up to 253 characters, not an IP address." },
          ],
          exampleBody: { name: "Studio NAS", tunnelHostname: "agent-1.example.com" },
          response: "201 with `{ id, enrollToken, tunnelKey, tunnelHostname }`. Save `enrollToken` and `tunnelKey` now: they aren't shown again.",
          notes: ["A missing or invalid hostname returns 400 with `code: \"TUNNEL_HOSTNAME_REQUIRED\"` or `\"TUNNEL_HOSTNAME_INVALID\"`."],
        },
        {
          id: "delete-agent", method: "DELETE", path: "/api/agents/{id}", title: "Delete an agent", scopes: ["agents:manage"], approval: true,
          summary: "Deletes an agent and disconnects it. The storage roots it serves are deleted with it; the files on the machine aren't touched.",
          pathParams: [agentId],
          response: "200 with `{ ok: true }`.",
          notes: ["An agent that isn't in the workspace returns 404."],
        },
        {
          id: "set-tunnel", method: "PUT", path: "/api/agents/{id}/tunnel", title: "Change an agent's tunnel", scopes: ["agents:manage"], approval: true,
          summary:
            "Sets the tunnel hostname with a new key, issues a new key, or turns the tunnel off. With the tunnel off, downloads " +
            "stream through Filestor over the agent's connection instead.",
          pathParams: [agentId],
          body: [
            { name: "action", type: "\"enable\" | \"rotate\" | \"disable\"", required: true, description: "`enable` and `rotate` both store `hostname` and issue a new key, replacing the old one. `disable` removes the hostname and key." },
            { name: "hostname", type: "string", description: "The tunnel hostname, as for Create an agent. Required for `enable` and `rotate`." },
          ],
          exampleBody: { action: "rotate", hostname: "agent-1.example.com" },
          response: "200 with `{ ok: true, tunnelKey }` for `enable` and `rotate`, the new key shown once; `{ ok: true }` for `disable`.",
          notes: [
            "An agent that isn't in the workspace returns 404. A missing or invalid hostname returns 400 with `code: \"TUNNEL_HOSTNAME_REQUIRED\"` or `\"TUNNEL_HOSTNAME_INVALID\"`.",
          ],
        },
      ],
    },
  ],
  objects: [
    {
      name: "Agent",
      description: "An agent registered in the workspace. Timestamps are milliseconds since the Unix epoch.",
      fields: [
        { name: "id", type: "string", description: "The agent's ID." },
        { name: "organizationId", type: "string", description: "The workspace." },
        { name: "name", type: "string", description: "Its name." },
        { name: "online", type: "boolean", description: "Whether it's connected now." },
        { name: "hasPendingEnrollment", type: "boolean", description: "True until the agent has enrolled with its enrollment token." },
        { name: "tunnelHostname", type: "string | null", description: "Its tunnel hostname; null when the tunnel is off. The key is never returned." },
        { name: "createdAt", type: "integer", description: "When it was created." },
        { name: "lastSeenAt / revokedAt", type: "integer | null", description: "When it was last seen, and when it was revoked." },
        { name: "currentVersion / currentOs / currentArch", type: "string | null", description: "What the agent last reported running." },
        { name: "reportedUpdateChannel / reportedAutoUpdate", type: "string / boolean | null", description: "The agent's own update settings, as it last reported them. They're set on the machine, not through the API." },
        { name: "lastUpdateCheckAt / lastUpdateAppliedAt", type: "integer | null", description: "When it last checked for and last installed an update." },
      ],
    },
  ],
};
