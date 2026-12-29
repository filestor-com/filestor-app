import type { ApiArea } from "./types";

export const platformArea: ApiArea = {
  slug: "platform",
  title: "Platform administration",
  blurb: "For Filestor's operators: agent releases and audit log retention.",
  intro:
    "These endpoints are for Filestor's own operators (app admins) only. Ordinary workspace tokens can't get their scopes: only " +
    "an app admin with two-factor authentication can create a token with them, and such a token carries only platform scopes " +
    "and expires within 7 days (24 hours by default). Every request checks again that its user is still an app admin.",
  prefixes: ["/api/admin", "/api/agent-releases"],
  groups: [
    {
      id: "releases",
      title: "Agent releases",
      intro:
        "The release catalog tells agents which version to install for their channel, operating system and architecture: " +
        "the newest version by semantic versioning. Publishing and deleting each run at most 3 times per token and 6 per user " +
        "every 5 minutes; past that, the approved request returns 429 `ACTION_PROOF_LIMITED` with `Retry-After` and stays approved.",
      endpoints: [
        {
          id: "list-releases", method: "GET", path: "/api/agent-releases", title: "List releases", scopes: ["platform:releases:read"],
          summary: "Lists every published release, newest first.",
          response: "200 with `AgentRelease[]`.",
        },
        {
          id: "publish-release", method: "POST", path: "/api/agent-releases", title: "Publish a release", scopes: ["platform:releases:manage"], approval: true,
          summary: "Adds a release binary to the catalog.",
          body: [
            { name: "version", type: "string", required: true, description: "A semantic version such as `1.4.2`, up to 64 characters; each number at most 15 digits without leading zeros." },
            { name: "channel", type: "string", description: "Default `stable`. Trimmed; 1–64 bytes of UTF-8 without control characters." },
            { name: "os", type: "\"linux\" | \"darwin\" | \"windows\"", required: true, description: "The operating system." },
            { name: "arch", type: "\"amd64\" | \"arm64\"", required: true, description: "The architecture." },
            { name: "url", type: "string", required: true, description: "Where agents download the binary: `https://`, up to 512 bytes, a plain host name or IPv4 address, an optional port, and a path of unreserved characters or `%HH` escapes." },
            { name: "sha256", type: "string", required: true, description: "The binary's SHA-256, 64 hex characters. Stored lowercased." },
            { name: "ed25519Signature", type: "string", required: true, description: "The binary's Ed25519 signature: 64 bytes in base64 or base64url, padded or not. The server checks its format only." },
            { name: "mandatory", type: "boolean", description: "Default `false`." },
            { name: "releaseNotes", type: "string", description: "Up to 4,096 bytes of UTF-8." },
          ],
          exampleBody: {
            version: "1.4.2", channel: "stable", os: "linux", arch: "amd64",
            url: "https://downloads.example.com/filestor-agent/1.4.2/linux-amd64", sha256: "…", ed25519Signature: "…",
          },
          response: "201 with the new AgentRelease.",
          notes: ["Invalid input returns 400 with a message naming the first field that failed."],
        },
        {
          id: "delete-release", method: "DELETE", path: "/api/agent-releases/{id}", title: "Delete a release", scopes: ["platform:releases:manage"], approval: true,
          summary: "Removes a release from the catalog, so agents stop being offered it.",
          pathParams: [{ name: "id", type: "string", required: true, description: "The release's `id`." }],
          response: "200 with `{ ok: true }`, also when no such release exists.",
        },
      ],
    },
    {
      id: "audit-retention",
      title: "Audit log retention",
      intro:
        "How long every workspace's audit log keeps its events. Older events are deleted in the background, so shortening the " +
        "period removes history. A token can change it once per token " +
        "and twice per user every 5 minutes; past that, the approved request returns 429 `ACTION_PROOF_LIMITED` with `Retry-After`.",
      endpoints: [
        {
          id: "get-retention", method: "GET", path: "/api/admin/audit-settings", title: "Get the retention period", scopes: ["platform:audit:read"],
          summary: "Returns the current retention period, 90 days unless it was changed.",
          response: "200 with `{ retentionDays }`.",
        },
        {
          id: "set-retention", method: "PATCH", path: "/api/admin/audit-settings", title: "Change the retention period", scopes: ["platform:audit:manage"], approval: true,
          summary: "Sets how many days audit events are kept, for every workspace.",
          body: [{ name: "retentionDays", type: "number", required: true, description: "7–3650 days. A fraction is rounded down." }],
          exampleBody: { retentionDays: 180 },
          response: "200 with `{ retentionDays }`, the stored value.",
          notes: [
            "A value out of range returns 400.",
            "If the setting changed after you approved, the change doesn't run and returns 409 `ACTION_PROOF_IMPACT_CHANGED`.",
          ],
        },
      ],
    },
  ],
  objects: [
    {
      name: "AgentRelease",
      description: "A release binary in the catalog.",
      fields: [
        { name: "id", type: "string", description: "The release's ID." },
        { name: "version", type: "string", description: "Its semantic version." },
        { name: "channel", type: "string", description: "Its channel, e.g. `stable`." },
        { name: "os / arch", type: "string", description: "The operating system and architecture it's for." },
        { name: "url", type: "string", description: "Where agents download it." },
        { name: "sha256", type: "string", description: "The binary's SHA-256, lowercase hex." },
        { name: "ed25519Signature", type: "string", description: "The binary's signature, as published." },
        { name: "mandatory", type: "boolean", description: "Whether it's marked mandatory." },
        { name: "releaseNotes", type: "string | null", description: "Its notes." },
        { name: "publishedAt", type: "integer", description: "Milliseconds since the Unix epoch." },
      ],
    },
  ],
};
