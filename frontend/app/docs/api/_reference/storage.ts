import type { ApiArea, ApiField } from "./types";

const rootId: ApiField = { name: "id", type: "string", required: true, description: "The storage root's ID." };

export const storageArea: ApiArea = {
  slug: "storage",
  title: "Storage roots",
  blurb: "The R2, S3 and Local Drive Agent locations a workspace stores files in.",
  intro:
    "A storage root is a place the workspace keeps files: a Cloudflare R2 bucket, an Amazon S3 (or S3-compatible) bucket, " +
    "or a folder on a computer running the Local Drive Agent. Every file path starts with its root's `path`, such as " +
    "`r2://my-bucket/team`. Any member can list the roots they can read; managing roots needs a workspace owner or admin.",
  prefixes: ["/api/roots"],
  groups: [
    {
      id: "roots",
      title: "Roots",
      intro:
        "Owners, admins and editors see every root. Viewers see open roots, and restricted roots only when one of their groups " +
        "has a grant on them. Access keys are write-only: no response ever includes `accessKeyId` or `secretAccessKey`.",
      endpoints: [
        {
          id: "list-roots", method: "GET", path: "/api/roots", title: "List roots", scopes: ["roots:read"],
          summary: "Lists the workspace's roots that the token's user can see.",
          response: "200 with `Root[]`.",
        },
        {
          id: "bootstrap", method: "GET", path: "/api/roots/bootstrap", title: "List roots and management access", scopes: ["roots:read"],
          summary: "Returns the same roots as List roots, plus whether the token's user may manage them (an owner or admin).",
          response: "200 with `{ canManage, roots: Root[] }`.",
        },
        {
          id: "create-root", method: "POST", path: "/api/roots", title: "Create a root", scopes: ["roots:manage"], approval: true,
          summary:
            "Adds a storage root. Needs a workspace owner or admin. New roots are `open`. Filestor tries to turn on bucket versioning " +
            "only for S3 roots. The root is still added if that request fails.",
          body: [
            { name: "name", type: "string", required: true, description: "The root's display name." },
            { name: "provider", type: "\"r2\" | \"s3\" | \"agent\"", required: true, description: "Where the files live. The fields below that apply depend on it." },
            { name: "bucket", type: "string", description: "R2 and S3: the bucket name. Required." },
            { name: "endpoint", type: "string", description: "R2: the account's `https://` S3 API endpoint. Required. S3: an `https://` endpoint for an S3-compatible provider; leave it out for AWS." },
            { name: "region", type: "string", description: "S3: the bucket's region, e.g. `us-east-1`. Required." },
            { name: "accessKeyId", type: "string", description: "R2 and S3: the access key ID. Required; never returned." },
            { name: "secretAccessKey", type: "string", description: "R2 and S3: the secret access key. Required; stored encrypted and never returned." },
            { name: "prefix", type: "string", description: "R2 and S3: limit the root to this folder of the bucket. Leading and trailing slashes are dropped." },
            { name: "agentId", type: "string", description: "Agent: the ID of an enrolled, unrevoked Local Drive Agent in this workspace. Required." },
            { name: "agentRootPath", type: "string", description: "Agent: an absolute folder path on the agent's computer, without `..` segments. Required." },
          ],
          exampleBody: {
            name: "Team files", provider: "s3", bucket: "acme-team-files", region: "us-east-1",
            accessKeyId: "ACCESS_KEY_ID", secretAccessKey: "…", prefix: "shared",
          },
          response: "201 with the new Root.",
          notes: [
            "Any invalid value (a missing required field, a non-HTTPS or disallowed endpoint, an unknown agent) returns 400 with one generic message that doesn't say which field was wrong.",
            "A root can't start inside another root's reserved `.filestor` folder.",
          ],
        },
        {
          id: "set-read-mode", method: "PATCH", path: "/api/roots/{id}", title: "Change who can read a root", scopes: ["roots:manage"], approval: true,
          summary:
            "Sets a root's read mode. Needs a workspace owner or admin. Editors, admins and owners can always read every root; " +
            "the mode decides what viewers can read.",
          pathParams: [rootId],
          body: [
            { name: "readMode", type: "\"open\" | \"restricted\"", required: true, description: "`open`: every member can read. `restricted`: viewers read only what their groups are granted." },
          ],
          exampleBody: { readMode: "restricted" },
          response: "200 with `{ ok: true, readMode }`.",
        },
        {
          id: "delete-root", method: "DELETE", path: "/api/roots/{id}", title: "Delete a root", scopes: ["roots:manage"], approval: true,
          summary:
            "Removes a root from the workspace. Needs a workspace owner or admin. The files in the bucket or on the agent's computer are not deleted.",
          pathParams: [rootId],
          response: "200 with `{ ok: true }`.",
          notes: [
            "A root that stores boards can't be deleted: the server returns 409 `ROOT_IN_USE_BY_BOARDS`. Move or remove the boards first.",
            "A root hosting Agent Context returns 409 `ROOT_IN_USE_BY_AGENT_CONTEXT`. Detach the empty database under Agents before removing this root.",
            "A root that stores issue databases returns 409 `ROOT_IN_USE_BY_ISSUE_DATABASES` until deletion of those databases finishes.",
          ],
        },
      ],
    },
    {
      id: "versioning",
      title: "Versioning and CORS",
      intro:
        "Bucket settings for R2 and S3 roots. They need a workspace owner or admin. File version history needs bucket versioning, " +
        "which Amazon S3 supports and Cloudflare R2 doesn't.",
      endpoints: [
        {
          id: "get-versioning", method: "GET", path: "/api/roots/{id}/versioning", title: "Get bucket versioning", scopes: ["roots:manage"],
          summary: "Reads the bucket's versioning status.",
          pathParams: [rootId],
          response:
            "200 with `{ supported, status, reason? }`. `status` is `Enabled`, `Suspended` or `Disabled`. `supported` is false for agent roots, " +
            "and for buckets that don't support versioning or whose keys can't read it (`reason` says why).",
          notes: ["If the bucket can't be reached, the server returns 400 with a generic storage error."],
        },
        {
          id: "set-versioning", method: "PATCH", path: "/api/roots/{id}/versioning", title: "Turn bucket versioning on or off", scopes: ["roots:manage"], approval: true,
          summary:
            "Turns versioning on, or suspends it. Suspending stops new versions; the bucket keeps the versions it already has.",
          pathParams: [rootId],
          body: [{ name: "enabled", type: "boolean", required: true, description: "`true` to enable, `false` to suspend." }],
          exampleBody: { enabled: true },
          response: "200 with `{ ok: true, status }`, where `status` is `Enabled` or `Suspended`.",
          notes: [
            "A provider that doesn't support versioning, such as R2, returns 501 with `code: \"VERSIONING_NOT_SUPPORTED\"` and a message.",
            "An agent root returns 400.",
          ],
        },
        {
          id: "check-cors", method: "GET", path: "/api/roots/{id}/cors", title: "Check bucket CORS", scopes: ["roots:manage"],
          summary:
            "Checks whether the bucket's CORS rules let the Filestor app load previews from it. Read-only: CORS is set in the provider's dashboard.",
          pathParams: [rootId],
          response:
            "200 with `{ supported, expectedOrigin, configured, matchesAppOrigin, configuredOrigins, matchedRuleId, source, reason? }`. " +
            "Agent roots return only `{ supported: false, expectedOrigin }`.",
          notes: [
            "`source` is `bucket` when Filestor could read the bucket's CORS rules, or `object` when the keys can't, and it sent a test preflight request instead.",
          ],
        },
      ],
    },
  ],
  objects: [
    {
      name: "Root",
      description: "A storage root. Access keys are never included.",
      fields: [
        { name: "id", type: "string", description: "The root's ID." },
        { name: "organizationId", type: "string", description: "The workspace it belongs to." },
        { name: "name", type: "string", description: "Display name." },
        { name: "provider", type: "\"r2\" | \"s3\" | \"agent\"", description: "Where the files live." },
        { name: "path", type: "string", description: "The prefix of every file path in the root: `r2://bucket[/prefix]`, `s3://bucket[/prefix]` or `agent://<agentId>/<folder>`." },
        { name: "r2Bucket / r2Endpoint / r2Prefix", type: "string | null", description: "Bucket, endpoint and prefix for R2 and S3 roots (S3 too, despite the name); null for agent roots." },
        { name: "s3Region", type: "string | null", description: "The region of an S3 root." },
        { name: "agentId / agentRootPath", type: "string | null", description: "The agent and folder of an agent root." },
        { name: "readMode", type: "\"open\" | \"restricted\"", description: "Who can read it." },
        { name: "createdAt", type: "integer", description: "Milliseconds since the Unix epoch." },
      ],
    },
  ],
};
