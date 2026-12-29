import Link from "next/link";
import { Callout, Code, DocsArticle, GuideList, H2, H3, InlineLink, P, Pre, UiPath } from "@/app/docs/_components/docs-components";
import { apiAreas } from "@/app/docs/api/_reference";
import { API_BASE_URL } from "@/app/docs/api/_reference/types";

export const metadata = {
  title: "Using the API - Filestor Docs",
};

const errors: [string, string, string][] = [
  ["400", "MIXED_CREDENTIALS", "The request sent a session cookie and a token. Send only the token."],
  ["400", "BOARD_INVALID_QUERY", "A board list's query value is out of range or unknown, e.g. `limit=500`, `state=bogus` (\"Unknown state\") or `assignee=nobody` (an assignee is `me`, `unassigned` or a member ID). The message says which."],
  ["400", "BOARD_INVALID_INPUT", "A value in a board request's body breaks a rule the server checks itself, e.g. `\"state\":\"bogus\"` in an issue update, or a field in `set` without its revision in `expected`. The message says which."],
  ["400", "INVALID_BODY, INVALID_QUERY, API_TOKEN_INVALID_INPUT, ACCOUNT_SESSION_INVALID_INPUT, ACTION_PROOF_INVALID_INPUT", "The body or query of an account, token, approval-request or billing request, or of a workspace read, update, delete or invitation request, isn't what the endpoint accepts: a missing or unknown field, a wrong type, an unknown value, or JSON that doesn't parse. These endpoints answer bad input with 400, never 422."],
  ["400", "BOARD_INVALID_CURSOR", "The `cursor` is malformed or belongs to another list."],
  ["400", "BOARD_ASSIGNEE_INELIGIBLE", "The member can't be assigned issues on this board (see List assignable members)."],
  ["400", "BOARD_IDEMPOTENCY_KEY_REQUIRED", "A write that needs an `Idempotency-Key` didn't send a UUID."],
  ["401", "INVALID_API_TOKEN", "The token isn't in the token format (see Authenticate), or is unknown, expired or revoked, or its user left the workspace."],
  ["401", "UNAUTHORIZED", "No credentials were sent, on the principal, account, token and workspace endpoints. Other endpoints answer this without a code."],
  ["402", "SUBSCRIPTION_REQUIRED", "The workspace's subscription has lapsed."],
  ["403", "AUTH_METHOD_NOT_ALLOWED", "The route doesn't accept API tokens, or doesn't exist. Tokens never get 404 for an unknown path."],
  ["403", "INSUFFICIENT_SCOPE", "The token doesn't have the route's scope."],
  ["403", "FORBIDDEN, BOARD_FORBIDDEN", "The token's user doesn't have the role this needs right now."],
  ["403", "ACTION_REAUTH_REQUIRED", "A person must approve this request in the app first. See Approval in the app."],
  ["404", "BOARD_NOT_FOUND, BOARD_ISSUE_NOT_FOUND, BOARD_COMMENT_NOT_FOUND, BOARD_ASSET_NOT_FOUND, BOARD_GITHUB_BINDING_NOT_FOUND, BOARD_GITHUB_ACCOUNT_NOT_FOUND, ACTION_PROOF_NOT_FOUND, …", "The resource doesn't exist, or the user can't read it. The code names the resource whose ID is wrong, even when that ID is malformed, such as a comment ID of `null` under a real issue (`BOARD_COMMENT_NOT_FOUND`)."],
  ["409", "BOARD_FIELD_CONFLICT, BOARD_SETTINGS_CONFLICT", "A revision you sent is stale. The body's `conflict` has the current values."],
  ["409", "BOARD_ARCHIVED, BOARD_ISSUE_ARCHIVED", "The board or issue is archived and can't be changed. Restore it first."],
  ["409", "BOARD_QUESTION_CHANGED", "Mark answered named a question that a newer one replaced. `conflict.openQuestionCommentId` names the open one."],
  ["409", "BOARD_ANCHOR_CHANGED", "A move's `beforeIssueId` isn't an active issue in the target state any more. Read the board and retry."],
  ["409", "BOARD_KEY_TAKEN", "The workspace already uses or reserves that key."],
  ["409", "IDEMPOTENCY_KEY_REUSED", "The idempotency key was used for a different request."],
  ["410", "BOARD_GITHUB_IMPORT_REMOVED", "Importing GitHub issues was removed. Link pull requests with `mode: \"pull_requests\"` instead."],
  ["422", "(validation)", "The request doesn't fit the endpoint's schema: `{ \"type\": \"validation\", \"on\": \"query\", \"found\": … }`. Boards, files, storage, sharing, groups, agents and platform endpoints, and the plan and ownership-transfer endpoints, check the request this way first."],
  ["413, 415", "BOARD_IMAGE_TOO_LARGE, BOARD_IMAGE_UNSUPPORTED", "An image upload is over 10 MiB or 16 megapixels, or isn't a PNG, JPEG or WebP image."],
  ["429", "API_TOKEN_RATE_LIMITED, BOARD_IMAGE_BUSY, …", "Too many requests of this kind. Wait for `Retry-After` seconds."],
  ["503", "AUTH_CHECK_UNAVAILABLE, BILLING_CHECK_UNAVAILABLE", "A check couldn't run. Retry with backoff."],
];

function Ticks({ text }: { text: string }) {
  return <>{text.split(/(`[^`]+`)/).map((part, index) => (part.startsWith("`") ? <Code key={index}>{part.slice(1, -1)}</Code> : part))}</>;
}

export default function ApiOverview() {
  return (
    <DocsArticle
      title="Using the API"
      description="Call Filestor from scripts, servers, CI and coding agents with a personal API token: authentication, scopes, errors, idempotency keys, revisions, pagination and limits."
    >
      <H2 id="basics">Basics</H2>
      <GuideList>
        <li>
          The API is served at <Code>{API_BASE_URL}</Code>. Every path starts with <Code>/api</Code>. Use this address in scripts,
          CI and the CLI. <Code>https://www.filestor.com/api/…</Code> also reaches the API today, because the web app forwards its
          own <Code>/api</Code> requests there, but that forwarding is for the web app: it isn&apos;t a supported API address and can
          change.
        </li>
        <li>Requests and responses are JSON. Send <Code>Content-Type: application/json</Code> with a JSON body; image uploads are <Code>multipart/form-data</Code>.</li>
        <li>IDs are opaque strings, and revisions and issue numbers are decimal strings. Timestamps are ISO 8601 strings in UTC, except in files, search and notes, where they&apos;re Unix times in milliseconds. Each object&apos;s fields say which.</li>
        <li>Tokens are for servers, scripts and command-line tools. Browsers on other sites can&apos;t call the API with them.</li>
        <li>Write paths exactly as the reference shows them, without a trailing slash: some endpoints refuse one with <Code>AUTH_METHOD_NOT_ALLOWED</Code>.</li>
      </GuideList>
      <P>
        Prefer a terminal? The <InlineLink href="/docs/api/cli">filestor command-line tool</InlineLink> calls the same endpoints with
        the same token. It reads <Code>FILESTOR_BASE_URL</Code>, <Code>FILESTOR_API_TOKEN</Code> and <Code>FILESTOR_CLIENT_LABEL</Code>,
        the same names the <InlineLink href="/docs/cookbook/api">API cookbook</InlineLink>&apos;s examples use.
      </P>

      <H2 id="create-token">Create a token</H2>
      <GuideList>
        <li>Open <InlineLink href="/settings/account#api-tokens">Settings → Account</InlineLink> and choose <UiPath>New token preview</UiPath> under API tokens.</li>
        <li>Name the token, pick the workspace it works in, and choose its permissions. Presets cover common jobs: <strong>Board agent</strong> (read and work on board issues), <strong>Board manager</strong>, <strong>Files read-only</strong> and <strong>Files read and write</strong>.</li>
        <li>Choose when it expires: 30 days by default, or a date up to 90 days away.</li>
        <li>Confirm with your password, Google or two-factor code, then copy the token. It&apos;s shown only once.</li>
      </GuideList>
      <P>
        A token acts as you, in the workspace you picked: its workspace permissions (files, boards, sharing and so on) reach only
        that workspace. Account-wide permissions, which you add separately and the form warns about, act on your account beyond
        it, for example your sessions, memberships and publishing profile. A token can only have permissions your role allows: viewers can create read
        tokens, editors can also write files and work on boards, and management permissions need an admin or owner. You can
        have up to 20 active tokens per workspace, and revoke any of them from the same page.
      </P>

      <H2 id="authenticate">Authenticate</H2>
      <P>Send the token as a Bearer token. Check it with <Code>GET /api/principal</Code>, which needs no scope:</P>
      <Pre>{`export FILESTOR_API_TOKEN="fst_pat_v1_…"
curl "${API_BASE_URL}/api/principal" \\
  -H "Authorization: Bearer $FILESTOR_API_TOKEN"`}</Pre>
      <Pre>{`{
  "user": { "id": "…", "name": "Ada" },
  "authentication": { "kind": "apiToken", "id": "…", "scopes": ["boards:read", "boards:write"], "expiresAt": "2026-12-23T11:50:12.308Z" },
  "organization": { "id": "…", "memberId": "…", "role": "editor", "recognizedRole": "editor" }
}`}</Pre>
      <P>
        A token is <Code>fst_pat_v1_</Code> followed by 22 characters, a dot and 43 characters, each an ASCII letter, a digit,{" "}
        <Code>-</Code> or <Code>_</Code>: 77 characters in all. The <Code>fst_pat_v1_</Code> prefix is lowercase, while{" "}
        <Code>Bearer</Code> can be written in any case. The API answers a value in any other format, such as a token copied with a
        character missing or added, the same way as an unknown, expired or revoked token: 401 <Code>INVALID_API_TOKEN</Code>. The{" "}
        <InlineLink href="/docs/api/cli#configure">command-line tool</InlineLink> checks the format first and stops with{" "}
        <Code>TOKEN_PROVIDER_FAILED</Code> without sending anything.
      </P>
      <P>
        <Code>role</Code> is your stored workspace role; <Code>recognizedRole</Code> is the same role when it&apos;s one Filestor knows
        (<Code>owner</Code>, <Code>admin</Code>, <Code>editor</Code> or <Code>viewer</Code>), and null otherwise.
      </P>
      <Callout>
        Keep tokens secret: anyone with one can act as you within its permissions. Don&apos;t send a Filestor session cookie in the
        same request, or the API refuses it with <Code>MIXED_CREDENTIALS</Code>.
      </Callout>

      <H2 id="scopes">Scopes and roles</H2>
      <P>
        A scope says what kind of request a token may make, such as <Code>boards:read</Code> or <Code>files:write</Code>. Each
        endpoint in the reference lists the scope it needs. Your role still applies on every request: if you lose access to a
        board or your role changes, the token loses it too.
      </P>
      <P>
        Some actions are available only in the app, such as creating tokens, changing who can read a board and deleting a
        board. Calling them with a token returns <Code>AUTH_METHOD_NOT_ALLOWED</Code>. The reference lists only what tokens can call.
      </P>

      <H2 id="errors">Errors</H2>
      <P>
        Errors return a JSON body with a message and, usually, a stable code to branch on. Two exceptions: a request with no
        credentials at all gets 401 <Code>{'{"error":"Unauthorized"}'}</Code> without a code, except on the principal, account,
        token and workspace endpoints (<Code>/api/principal</Code>, <Code>/api/account</Code>, <Code>/api/token</Code> and{" "}
        <Code>/api/organization</Code>), which add <Code>{'"code":"UNAUTHORIZED"'}</Code>; and a body that isn&apos;t valid JSON gets
        400 with a plain-text <Code>Bad Request</Code>, except on the endpoints that answer all bad input with a code (see below).
      </P>
      <Pre>{`{ "error": "limit must be 1–100", "code": "BOARD_INVALID_QUERY" }`}</Pre>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-left text-sm">
          <thead>
            <tr className="text-xs uppercase tracking-wide text-text-muted">
              <th className="py-2 pr-4 font-semibold">Status</th>
              <th className="py-2 pr-4 font-semibold">Code</th>
              <th className="py-2 font-semibold">Meaning</th>
            </tr>
          </thead>
          <tbody>
            {errors.map(([status, code, meaning]) => (
              <tr key={code} className="border-t border-border-subtle align-top">
                <td className="py-2 pr-4 font-mono text-text-primary">{status}</td>
                <td className="py-2 pr-4 font-mono text-xs text-text-primary">{code}</td>
                <td className="py-2 leading-6 text-text-secondary"><Ticks text={meaning} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <H3>400 or 422</H3>
      <P>
        Bad input gets a 400 or a 422 depending on where the endpoint checks it, not on how wrong it is:
      </P>
      <GuideList>
        <li>
          <strong>422</strong> comes from the endpoint&apos;s schema, which most endpoints check first: a required field is missing, a
          value has the wrong type, a field the schema forbids is sent, a value is longer than allowed, or a value isn&apos;t in
          a list the schema fixes, such as a board list&apos;s <Code>sort</Code> or a comment&apos;s <Code>intent</Code>.
        </li>
        <li>
          <strong>400 with a code</strong> comes from the endpoint&apos;s own checks. Boards check most values themselves, including
          whether a <Code>state</Code>, <Code>limit</Code> or activity <Code>origin</Code> is one they accept. On the issue list,{" "}
          <Code>state=bogus</Code> is 400 <Code>BOARD_INVALID_QUERY</Code>, while <Code>sort=bogus</Code> on the same list is 422,
          and <Code>limit=500</Code> is 400 while <Code>limit=12345</Code>, longer than the schema allows, is 422. In a body, the
          code is <Code>BOARD_INVALID_INPUT</Code>: <Code>{'"state":"bogus"'}</Code> in an issue update is 400{" "}
          <Code>BOARD_INVALID_INPUT</Code>.
        </li>
        <li>
          <strong>Always 400 with a code</strong> on account, token, approval-request and billing endpoints and on workspace reads,
          updates, deletion and invitations: they answer every kind of bad input with <Code>INVALID_BODY</Code>, <Code>INVALID_QUERY</Code> or
          their own <Code>*_INVALID_INPUT</Code> code, never 422.
        </li>
        <li>A few 400s carry only a message, such as an invalid file name.</li>
      </GuideList>
      <P>
        Either way, fix the request rather than retrying it. Branch on <Code>code</Code> when there is one, and on the status otherwise.
      </P>
      <P>
        The <InlineLink href="/docs/api/cli#call">filestor CLI</InlineLink> checks input against the contract before sending it, so
        many of these, such as <Code>state=bogus</Code> on the issue list, stop there with <Code>INVALID_INPUT</Code> (exit 2) and never
        reach the API.
      </P>

      <H2 id="file-save-recovery">Correct a refused file save</H2>
      <P>
        For <InlineLink href="/docs/api/files#save-text">Save a text file</InlineLink>, use an editor,
        admin or owner in a workspace that allows writes. Send a Bearer token alone. If it is valid,{" "}
        <Code>GET /api/principal</Code> shows the workspace, role and scopes. Keep the token out of logs.
      </P>
      <GuideList>
        <li>
          <Code>403 INSUFFICIENT_SCOPE</Code> means the token lacks <Code>files:write</Code>.
          A token with only <Code>files:read</Code> can read a permitted file. To save it, use a token
          with write access to the same workspace.
        </li>
        <li>
          <Code>401 INVALID_API_TOKEN</Code> can mean the token expired. Verify your token source.
          Replace an expired token in your client with a new one from the app.
        </li>
        <li>
          A missing <Code>content</Code> field returns 422. Include the full storage <Code>path</Code>{" "}
          and the complete new <Code>content</Code> as strings.
        </li>
      </GuideList>
      <P>
        These refusals leave the file unchanged. Check the current contents, then send the corrected{" "}
        <Code>PUT /api/files/text</Code> once. Success returns 200 and replaces the file contents.
        Check the saved bytes with read access. On versioned S3 storage, each successful save can add
        a version. If you lost the response, check for a completed save before resending.
      </P>

      <H2 id="idempotency">Idempotency keys</H2>
      <P>
        Board writes need an <Code>Idempotency-Key</Code> header holding a fresh UUID. If a request times out, send it again
        with the same key: it won&apos;t run twice. The server remembers a key for 24 hours.
      </P>
      <GuideList>
        <li>A retry of a request that already ran returns the current result with the header <Code>idempotency-replayed: true</Code>.</li>
        <li>A request refused before it changed anything leaves no record of its key, because the refusal undoes the whole request, the key included. Sending it again with the same key runs it again, and the server checks it afresh. An image upload refused after it reserved an image keeps its key: see <InlineLink href="/docs/api/boards#upload-image">Upload an image</InlineLink>.</li>
        <li>A key belongs to one kind of operation. Reusing it for the same operation with a different body returns 409 <Code>IDEMPOTENCY_KEY_REUSED</Code>; reusing it for a different operation, such as a comment after an issue update, isn&apos;t detected and runs as a new request. Use a new key for each new change.</li>
      </GuideList>

      <H2 id="revisions">Revisions</H2>
      <P>
        Writes say which revision they expect, so two people can&apos;t silently overwrite each other. Revisions are strings that start
        at <Code>&quot;1&quot;</Code> and change with every write. Read the revisions from the
        resource (an issue&apos;s <Code>revisions</Code>, a board&apos;s <Code>settingsRev</Code>, a comment&apos;s <Code>bodyRev</Code>) and send them
        back with the change:
      </P>
      <Pre>{`curl -X PATCH "${API_BASE_URL}/api/boards/{boardId}/issues/{issueId}" \\
  -H "Authorization: Bearer $FILESTOR_API_TOKEN" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{"set":{"priority":1},"expected":{"priority":"2"}}'`}</Pre>
      <P>
        If someone changed the field first, you get 409 <Code>BOARD_FIELD_CONFLICT</Code> with the current value and revision in{" "}
        <Code>conflict.fields</Code>. Decide whether your change still applies, then retry with the new revision. The{" "}
        <InlineLink href="/docs/api/cli#output">CLI</InlineLink> shows only the revisions, so read the issue again there.
      </P>
      <P>
        A write that asks for what is already true changes nothing and returns 200 without checking the revision: archiving an
        archived issue or board, restoring an active one, or marking a question answered when the issue has no open question.
        Such a call doesn&apos;t mean your revision was current.
      </P>

      <H2 id="pagination">Pagination</H2>
      <P>
        Lists take <Code>limit</Code> and <Code>cursor</Code> and return <Code>{"{ items, nextCursor }"}</Code>. Pass{" "}
        <Code>nextCursor</Code> as the next request&apos;s <Code>cursor</Code> until it&apos;s <Code>null</Code>. Board lists default to 50
        items and allow up to 100; other areas note their own limits.
      </P>

      <H2 id="limits">Rate limits</H2>
      <P>
        There&apos;s no general request limit for tokens. A few sensitive operations have short budgets, and busy resources such as
        image uploads can push back. Either way the response is 429 with a <Code>Retry-After</Code> header in seconds: wait that
        long, then retry with the same idempotency key.
      </P>

      <H2 id="billing">Billing</H2>
      <P>
        Workspace data needs an active subscription. While it&apos;s lapsed, token requests for files and boards return 402
        <Code>SUBSCRIPTION_REQUIRED</Code>. Reading who you are, managing your own tokens and fixing billing still work.
      </P>

      <H2 id="approval">Approval in the app</H2>
      <P>
        A few high-impact actions, marked <strong>Needs approval in the app</strong> in the reference, run only after you approve
        them in Filestor. The flow:
      </P>
      <GuideList>
        <li>The first call returns 403 <Code>ACTION_REAUTH_REQUIRED</Code> with an <Code>actionProof</Code> holding an <Code>id</Code>, its <Code>state</Code>, <Code>expiresAt</Code> and an <Code>approvalPath</Code>.</li>
        <li>You open <Code>https://www.filestor.com</Code> + <Code>approvalPath</Code>, confirm it&apos;s you, and approve or deny. Pending requests also appear on <InlineLink href="/settings/account">Settings → Account</InlineLink>. Approving doesn&apos;t run the action.</li>
        <li>Send the identical request again with the header <Code>X-Filestor-Action-Proof: &lt;id&gt;</Code>. It runs once.</li>
      </GuideList>
      <P>
        A request waits 10 minutes for approval, and an approval is good for 5 minutes. Check one with{" "}
        <Code>GET /api/token/action-proofs/{"{id}"}</Code>, or cancel it with <Code>DELETE</Code> on the same path.
      </P>

      <H2 id="client">Identify your client</H2>
      <P>
        Send <Code>Filestor-Client: name/version</Code> (for example <Code>my-sync/1.4.0</Code>; the name is lowercase letters, digits and
        hyphens) so people can see which tool did the work. It never changes what a token may do. The label is shown as sent on
        comments and issue activity (<Code>clientLabel</Code>) and on an issue&apos;s <Code>lastWork.client</Code>, or as <Code>unknown</Code> when it&apos;s
        missing or malformed. The board activity feed shows a display name instead: <Code>Claude Code</Code>, <Code>Codex</Code>, <Code>Filestor CLI</Code> or{" "}
        <Code>MCP</Code> for those tools&apos; labels, and <Code>API</Code> for any other.
      </P>

      <H2 id="reference">Reference</H2>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {apiAreas.map((area) => (
          <li key={area.slug}>
            <Link
              href={`/docs/api/${area.slug}`}
              className="block h-full rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary px-4 py-3 transition-colors hover:border-border hover:bg-bg-hover"
            >
              <div className="text-base font-medium text-text-primary">{area.title}</div>
              <p className="mt-1 text-sm leading-6 text-text-secondary">{area.blurb}</p>
            </Link>
          </li>
        ))}
      </ul>
    </DocsArticle>
  );
}
