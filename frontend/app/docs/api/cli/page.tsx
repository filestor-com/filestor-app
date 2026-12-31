import { Callout, Code, DocsArticle, GuideList, H2, InlineLink, P, Pre } from "@/app/docs/_components/docs-components";
import { API_BASE_URL } from "@/app/docs/api/_reference/types";

export const metadata = {
  title: "Command-Line Tool - Filestor Docs",
};

/** The environment the `filestor` CLI reads (docs/design/apidoc-5-cli-docs.md). */
const CLI_ENVIRONMENT: [name: string, value: string, meaning: string][] = [
  ["FILESTOR_BASE_URL", API_BASE_URL, "Required. The API's https address, without /api."],
  ["FILESTOR_API_TOKEN", "fst_pat_v1_…", "Your API token. Operations that need a token stop with API_TOKEN_REQUIRED (exit 3) before any request when it's missing, and with TOKEN_PROVIDER_FAILED (exit 2) when it isn't in the token format."],
  ["FILESTOR_CONTEXT_REVISION", "Revision returned by the CLI", "Optional. Set it for the current task after reviewing the private instructions."],
  ["FILESTOR_CLIENT_LABEL", "my-sync/1.4.0", "Optional. The Filestor-Client label sent with the token, as name[/version]. The default is filestor-cli."],
];

/** Operation IDs start with their domain, which `operations list --domain` takes; `operations domains` lists them: filestor-sdk origin/main 780602f. */
const CLI_DOMAINS: [area: string, domains: string][] = [
  ["Boards", "`boards`, `boardIssues`, `boardComments`, `boardAssets`, `boardPullRequests`, `boardGitHub`"],
  ["Files and search", "`files`, `search`, `notes`"],
  ["Storage", "`roots`"],
  ["Sharing and publishing", "`shares`, `publish`"],
  ["Workspace", "`organization`, `groups`, `invitation`, `audit`"],
  ["Account and tokens", "`principal`, `account`, `apiToken`"],
  ["Agents", "`agents`, `agentReleases`"],
  ["Billing", "`stripe`"],
  ["Sign-in, sign-up, setup and health", "`auth`, `admin`, `signup`, `setup`, `system`"],
];

/** Operations a token (or no credential) can run whose input declares a credential or personal data,
 * so inline `--input` is refused: filestor-sdk origin/main 780602f (docs/design/apidoc-10-cli-refusals-and-input.md). */
const CLI_SENSITIVE_INPUT: [input: string, operations: string][] = [
  ["IDs and link tokens in the path", "`apiToken.actionProof.get`, `apiToken.actionProof.cancel`, `invitation.get`, `shares.getPublicInfo`, `shares.getPublicDownload`, `publish.getPublicPageByToken`, `publish.getPublicAssetByToken`, `signup.getIntent`, `auth.getPasswordResetContinuation`"],
  ["Passwords, codes and reset or setup tokens", "`auth.resetPassword`, `auth.resetPasswordRecovery`, `setup.create`, `signup.createEmailIntent`, `signup.verifyCode`"],
  ["Names, emails, usernames and slugs", "`auth.isUsernameAvailable`, `auth.requestPasswordReset`, `signup.sendVerification`, `account.organizations.create`, `account.organizationSlugs.check`, `organization.bound.update`"],
];

/** Every error `code` the CLI can print, with its exit code: filestor-sdk origin/main 79be41c
 * (docs/design/apidoc-12-cli-error-codes.md). Exit 7 is a success envelope, not an error. */
const CLI_ERROR_CODES: [code: string, exit: string, meaning: string][] = [
  ["INTERNAL", "1", "Something unexpected failed inside the CLI. The error gives no details."],
  ["LOCAL_IO", "1", "A local file couldn't be read, written or removed. `localCode` gives the system error, such as `EACCES` or `ENOSPC`."],
  ["OUTPUT_IO", "1", "Writing the result to standard output or to the `--output` file failed."],
  ["OUTPUT_LIMIT", "1", "The result is over the CLI's 32 MiB output limit, so nothing was printed. Ask for less, such as fewer pages."],
  ["CAPTURE_FAILED", "1", "The server succeeded, but the capture file couldn't be written."],
  ["NO_REPLACE_UNAVAILABLE", "1", "`download` or `call --output`: the file system can't create the file without the risk of replacing another one (it has no hard links), so nothing was written."],
  ["DOWNLOAD_TOO_LARGE", "1", "`download`: the file is larger than `--max-bytes`. Nothing was kept."],
  ["USAGE", "2", "The command line can't be used. `usage` lists the command's forms; `reason` with `flag` or `argument` says which flag or argument caused it. A missing command word gives `reason` `missing` with `argument` `command` (`filestor` alone) or `subcommand` (`filestor board`, `operations` or `skill` alone)."],
  ["UNKNOWN_OPERATION", "2", "`call`, `operations check` or `operations describe`: the operation ID isn't in the CLI's catalog, and isn't repeated back. Find it with `operations list`. Its `operationId` is `null`."],
  ["INVALID_CONFIG", "2", "A setting is missing or invalid, such as an empty or relative `FILESTOR_CAPTURE_DIR`. `variable` names it and `reason` says `missing` or `invalid`, never its value."],
  ["TOKEN_PROVIDER_FAILED", "2", "`FILESTOR_API_TOKEN` is set but isn't in the API token format, such as a token copied with a character missing or added, so nothing was sent. See Configure."],
  ["INVALID_INPUT", "2", "The input doesn't match the operation's contract. `issues` say where; see Call an operation."],
  ["INPUT_MALFORMED", "2", "The input isn't valid JSON. Empty input is malformed too, such as `--input -` with nothing on standard input or an empty file: only leaving out `--input` means `{}`."],
  ["INPUT_UNAVAILABLE", "2", "The input couldn't be read: the `--input @file` file is missing or isn't a regular file, or standard input is a terminal."],
  ["INPUT_TOO_LARGE", "2", "The input is over the limit: 64 KiB inline, 8 MiB from a file or standard input."],
  ["INPUT_ENCODING", "2", "The input isn't valid UTF-8, or starts with a byte-order mark."],
  ["INPUT_TOO_COMPLEX", "2", "The input is nested more than 100 levels deep or has more than 100,000 values."],
  ["INLINE_INPUT_REFUSED", "2", "The input carries a credential or personal data, so it can't be inline. Its fixed `message` says to pass the same JSON with `--input @<file>` or `--input -`; see Sensitive input."],
  ["CONFIRM_NOT_ADMITTED", "2", "`--confirm` on an operation that changes nothing."],
  ["CAPTURE_NOT_ADMITTED", "2", "`--capture` on an operation whose result has nothing to capture."],
  ["OUTPUT_REQUIRED", "2", "The result is binary, so it needs `--output <path>`."],
  ["OUTPUT_NOT_ADMITTED", "2", "`--output` on an operation whose result isn't binary."],
  ["TRANSFER_COMMAND_REQUIRED", "2", "Uploads go through `filestor upload` or `filestor board upload-image`, not `call`. No flag changes this, so it comes before `CONFIRMATION_REQUIRED`."],
  ["RETRY_NOT_ADMITTED", "2", "`--retry` on an operation that isn't safe to repeat. `operations check` reports `retrySafe`."],
  ["INVALID_OPTIONS", "2", "A file or board command's options failed the SDK's own check, before any file was read or request sent."],
  ["DESTINATION_EXISTS", "2", "`download` or `call --output`: the local file exists. Add `--overwrite` to replace it."],
  ["DESTINATION_INVALID", "2", "`download` or `call --output`: the local path can't be written. `reason` says why: `parent-missing` (its folder doesn't exist), `parent-not-directory` (a part of the path is a file), `not-regular-file` (the path is a folder, a link or another non-file) or `not-a-file-name`."],
  ["SOURCE_NOT_FILE", "2", "`upload` or `board upload-image`: `--file` isn't a regular file. `reason` is `missing` when nothing is there and `not-regular-file` for a folder or another non-file."],
  ["SOURCE_CHANGED", "2", "`upload` or `board upload-image`: the file changed, or couldn't be read, while the CLI checked it. Nothing was sent."],
  ["API_TOKEN_REQUIRED", "3", "The operation needs a token and `FILESTOR_API_TOKEN` isn't set."],
  ["CONFIRMATION_REQUIRED", "4", "The operation changes something, so it needs `--confirm`."],
  ["CAPTURE_REQUIRED", "4", "The result holds a secret, so the operation needs `--capture`."],
  ["CAPTURE_UNAVAILABLE", "4", "Capture can't be used. `reason` says why: Windows (`platform-unsupported`), no `FILESTOR_CAPTURE_DIR` (`directory-not-configured`), or a directory that failed the safety rule `check` names (`directory-refused`). A value that isn't an absolute path is `INVALID_CONFIG` instead; see Capture secrets."],
  ["CREDENTIAL_NOT_ACCEPTED", "4", "Only a signed-in browser session can call this operation, such as `admin.getUser`; no token can. `related` may name operations a token can call instead."],
  ["UNSUPPORTED_AUTH_MODE", "4", "The operation isn't for API clients, such as `agents.enroll` (`reason` `infrastructure`), which the Filestor agent calls with its own credential."],
  ["SKILL_PATH_REFUSED", "4", "`skill install` or `skill uninstall`: the skill folder or a file in it is a link or not a regular file, so the CLI leaves it alone."],
  ["SKILL_MODIFIED", "4", "`skill install` or `skill uninstall`: a file the CLI installed was changed since. `files` lists them; `--force` replaces them on install and removes them on uninstall."],
  ["SKILL_NOT_MANAGED", "4", "`skill uninstall`: the CLI didn't install that skill folder, so it removes nothing."],
  ["HTTP", "3, 4, 5 or 8", "The API refused the request; `status` and `serverCode` say why. The exit follows the status: 3 for 401, 4 for 402 and 403, 8 for `ACTION_REAUTH_REQUIRED`, 5 for any other."],
  ["UNEXPECTED_STATUS", "5", "The API answered with a status the contract doesn't declare."],
  ["UNEXPECTED_REPRESENTATION", "5", "The answer's type, headers or body don't match the contract, as with a proxy's error page."],
  ["BODY_TOO_LARGE", "5", "The answer's body is over the CLI's size limit."],
  ["MALFORMED_BODY", "5", "The answer's body is empty or isn't valid JSON."],
  ["REPEATED_CURSOR", "5", "`list`: the server returned a cursor it had already returned, so the listing stopped."],
  ["UNEXPECTED_RESULT", "5", "A file or board command got a result its operation can't produce."],
  ["NETWORK", "6", "The request couldn't reach the API. `networkCode`, such as `ENOTFOUND` or `ECONNREFUSED`, says why when it's known."],
  ["TIMEOUT", "6", "The request took longer than `--timeout-ms` or the CLI's default."],
  ["ABORTED", "6", "The command was interrupted, for example with Ctrl-C."],
  ["USER_ACTION_REQUIRED", "8", "A person has to do this in a browser, such as signing in or paying. `reason` says which kind."],
  ["BROWSER_SESSION_REQUIRED", "8", "The operation manages a browser session, which the CLI never holds, such as `auth.getSession` or `auth.signOut`."],
  ["ACTION_REAUTH_REQUIRED", "8", "The operation needs approval in the app, such as `roots.create`, which the CLI can't ask for, so it refuses before sending anything. As a `serverCode` of `HTTP`, the API asked for that approval."],
];

const exitCodes: [string, string][] = [
  ["0", "Success."],
  ["1", "A local failure, such as writing the output. With `performed: true`, the server already did the work."],
  ["2", "Usage, input or configuration, such as a malformed `--input` or a missing `--output`."],
  ["3", "Authentication, such as a missing or rejected token."],
  ["4", "Permission or policy: the token can't do this, or `--confirm` or `--capture` is missing."],
  ["5", "The API refused the request or answered unexpectedly."],
  ["6", "Network failure, timeout or interruption."],
  ["7", "Partial failure: some items of a bulk delete didn't succeed."],
  ["8", "Review agent instructions or finish a step in the browser."],
];

function Ticks({ text }: { text: string }) {
  return <>{text.split(/(`[^`]+`)/).map((part, index) => (part.startsWith("`") ? <Code key={index}>{part.slice(1, -1)}</Code> : part))}</>;
}

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-left text-sm">
        <thead>
          <tr className="text-xs uppercase tracking-wide text-text-muted">
            {head.map((cell) => <th key={cell} className="py-2 pr-4 font-semibold">{cell}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]} className="border-t border-border-subtle align-top">
              {row.map((cell, index) => (
                <td key={index} className={index < row.length - 1 ? "py-2 pr-4 font-mono text-xs text-text-primary" : "py-2 leading-6 text-text-secondary"}>
                  <Ticks text={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function CliGuide() {
  return (
    <DocsArticle
      title="Command-Line Tool"
      description="Call the Filestor API from a terminal, a script or a coding agent with the filestor command: install it, give it your token, and run any operation with JSON input and output."
    >
      <H2 id="overview">What it is</H2>
      <P>
        The <Code>filestor</Code> command ships in the <Code>@filestor/sdk</Code> package, beside the TypeScript client. It calls the
        same API with the same <InlineLink href="/docs/api#create-token">API token</InlineLink>, so the token&apos;s scopes and your role
        decide what it may do. Every command prints one JSON value, which makes it easy to use from scripts and agents.
      </P>

      <H2 id="install">Install</H2>
      <P>
        The package isn&apos;t published to npm yet. Build the CLI from the public <Code>filestor-sdk</Code> repository
        and install the packed file. You need Node.js 22 or later.
      </P>
      <Pre>{`git clone https://github.com/filestor-com/filestor-sdk.git
cd filestor-sdk
npm ci --ignore-scripts
npm run build
npm pack --ignore-scripts
npm install --global ./filestor-sdk-*.tgz
filestor --version`}</Pre>
      <P>
        <Code>filestor --version</Code> (or <Code>-V</Code>) prints the installed version as <Code>sdkVersion</Code>. Like every
        command that only reads the bundled catalog, it reports <Code>executionSupported: false</Code> with an{" "}
        <Code>executionNote</Code>: the flag says that this result executed nothing, not that operations can&apos;t be called.
      </P>

      <H2 id="configure">Configure</H2>
      <P>
        The CLI reads its settings only from the environment: no flag sets the server or the token. The{" "}
        <InlineLink href="/docs/cookbook/api">API cookbook</InlineLink>&apos;s curl examples use the same names.
      </P>
      <Table head={["Variable", "Example", "Meaning"]} rows={CLI_ENVIRONMENT} />
      <Pre>{`export FILESTOR_BASE_URL=${API_BASE_URL}
read -rs FILESTOR_API_TOKEN && export FILESTOR_API_TOKEN
export FILESTOR_CLIENT_LABEL=my-sync/1.4.0`}</Pre>
      <P>
        <Code>read -rs</Code> keeps the token out of your shell history. An invalid label or base URL stops with{" "}
        <Code>INVALID_CONFIG</Code> (exit 2) before any request. <Code>filestor --help</Code> lists the settings it reads under{" "}
        <Code>environment</Code>, split into <Code>required</Code> and <Code>optional</Code>.
      </P>
      <P>
        An API token is <Code>fst_pat_v1_</Code>, 22 characters, a dot and 43 characters, 77 characters in all (see{" "}
        <InlineLink href="/docs/api#authenticate">Authenticate</InlineLink>). The CLI checks the format before it sends anything: any
        other value, such as a token copied with a character missing or added, or with the quotes or a line break around it,
        stops with <Code>TOKEN_PROVIDER_FAILED</Code> (exit 2), which never says what is wrong with it. Copy the whole token again.
        A token in the right format that the API doesn&apos;t accept, because it&apos;s mistyped, expired or revoked, reaches the API
        and comes back as <Code>HTTP</Code> 401 <Code>INVALID_API_TOKEN</Code> (exit 3).
      </P>

      <H2 id="operations">Find an operation</H2>
      <P>
        The CLI names each endpoint by an operation ID, such as <Code>boards.get</Code> for{" "}
        <Code>GET /api/boards/{"{boardId}"}</Code>. These commands look an operation up in the catalog bundled with the CLI. None
        of them sends a request:
      </P>
      <Pre>{`filestor operations domains
filestor operations list
filestor operations list --domain boards
filestor operations describe boardComments.create
filestor operations check boardComments.create`}</Pre>
      <GuideList>
        <li><Code>operations domains</Code> gives every domain with its number of operations.</li>
        <li><Code>operations list</Code> gives each operation&apos;s ID, method, path, scopes and risk.</li>
        <li><Code>operations describe</Code> gives one operation in full: its parameters, request body and responses.</li>
        <li><Code>operations check</Code> says whether <Code>filestor call</Code> would run it with your settings, and whether it needs <Code>--confirm</Code>, <Code>--capture</Code> or <Code>--output</Code>.</li>
      </GuideList>
      <P>
        <Code>operations list</Code> prints the operations in <Code>operations</Code>. Each one&apos;s <Code>path</Code> uses the
        CLI&apos;s path names (see <InlineLink href="#call">Call an operation</InlineLink>). The scopes a token needs, all of them,
        are in <Code>x-filestor-auth.apiTokenScopesAll</Code>, which is missing when no token can call the operation (then{" "}
        <Code>x-filestor-auth.accepted</Code>, the credentials the API takes, has no <Code>apiToken</Code>). The risk is in{" "}
        <Code>x-filestor-risk</Code>, a list that is empty for a read and holds values such as <Code>write</Code>,{" "}
        <Code>destructive</Code>, <Code>public-sharing</Code> or <Code>secret-output</Code> otherwise. <Code>x-filestor-execution.modes</Code> gives
        each mode, such as <Code>apiToken</Code>, with its <Code>state</Code>, <Code>supported</Code> or <Code>unsupported</Code>, and <Code>x-filestor-retry-safe</Code> says whether{" "}
        <Code>--retry</Code> is allowed. <Code>operations describe</Code> has the same members under <Code>operation</Code>, beside{" "}
        <Code>input</Code>.
      </P>
      <Pre>{`filestor operations list --domain boardComments | jq -c '.operations[] | {operationId, scopes: .["x-filestor-auth"].apiTokenScopesAll, risk: .["x-filestor-risk"]}'
{"operationId":"boardComments.create","scopes":["boards:write"],"risk":["write"]}
{"operationId":"boardComments.get","scopes":["boards:read"],"risk":[]}
…`}</Pre>
      <P>
        <Code>operations domains</Code>, <Code>list</Code> and <Code>describe</Code> need no settings. <Code>operations check</Code>{" "}
        reads your settings, because its answer depends on them: it needs <Code>FILESTOR_BASE_URL</Code>, and a missing or invalid
        setting stops it with <Code>INVALID_CONFIG</Code> (exit 2), as for <Code>call</Code>. It works without a token: the report&apos;s{" "}
        <Code>tokenConfigured</Code> says whether one is set, and an operation that needs one is <Code>refused</Code> with{" "}
        <Code>API_TOKEN_REQUIRED</Code>.
      </P>
      <P>
        <Code>operations check</Code> never reads your token&apos;s scopes: it sends no request, so <Code>admitted</Code> isn&apos;t a
        promise. Its <Code>requiredScopes</Code> lists the scopes a token needs for the operation, all of them: <Code>[]</Code> when it
        needs none, such as <Code>principal.get</Code>, and <Code>null</Code> when the operation takes no API token, such as{" "}
        <Code>system.health</Code> or <Code>admin.getUser</Code>. Every report also has the same fixed <Code>scopeNote</Code> saying so.
        Compare the list with the <Code>scopes</Code> from <Code>filestor call principal.get</Code>: the server checks them, and your
        role, only when you call, and a token without one of them gets 403 <Code>INSUFFICIENT_SCOPE</Code>.
      </P>
      <Pre>{`filestor operations check files.create | jq -c '{admission, requiredScopes}'
{"admission":"admitted","requiredScopes":["files:write"]}`}</Pre>
      <P>
        An operation ID starts with its domain, which is what <Code>--domain</Code> takes. Board operations are split across six
        domains, so <Code>--domain boards</Code> lists only the board-level operations: the boards themselves, their assignable
        members, their activity and their work summary. The <InlineLink href="/docs/api/boards">Boards reference</InlineLink> groups
        the 33 CLI operations by the same six domains. Workspace ticket links are HTTP-only. An unknown domain, such as <Code>board</Code>, stops
        with <Code>USAGE</Code> (exit 2), and the error&apos;s <Code>domains</Code> lists the valid names. The catalog also describes endpoints that need a browser session, which a token can&apos;t
        call; <Code>operations check</Code> tells you before you try.
      </P>
      <Table head={["Area", "Domains"]} rows={CLI_DOMAINS} />

      <H2 id="call">Call an operation</H2>
      <P>
        <Code>filestor call &lt;operationId&gt;</Code> sends one request. Its input is one JSON object with up to four parts, and you
        leave out the parts the operation doesn&apos;t have:
      </P>
      <Pre>{`filestor call <operationId> --input '{"path":{},"query":{},"headers":{},"body":{}}'`}</Pre>
      <GuideList>
        <li><Code>path</Code> holds the path parameters, by the names the CLI gives them (see below).</li>
        <li><Code>query</Code> holds the query parameters and <Code>body</Code> the JSON request body.</li>
        <li><Code>headers</Code> holds request headers the operation takes, such as <Code>Idempotency-Key</Code>. The CLI adds the token and the client label itself.</li>
        <li>Pass the input inline, from a file with <Code>--input @input.json</Code>, or on standard input with <Code>--input -</Code>. The file must be a regular file: process substitution such as <Code>{"--input @<(jq -n …)"}</Code> fails with <Code>INPUT_UNAVAILABLE</Code> (exit 2), so pipe the JSON to <Code>--input -</Code> instead.</li>
        <li>Leave out <Code>--input</Code> for an operation that takes no input: the CLI then uses <Code>{"{}"}</Code>. Empty input isn&apos;t <Code>{"{}"}</Code>: <Code>--input -</Code> with nothing on standard input, an empty file or <Code>{"--input ''"}</Code> fails with <Code>INPUT_MALFORMED</Code> (exit 2).</li>
      </GuideList>
      <P>
        Most path parameter names match the reference&apos;s, but not all of them. The reference writes{" "}
        <Code>POST /api/boards/{"{boardId}"}/pull-requests/{"{pullRequestId}"}/hide</Code>, while{" "}
        <Code>boardPullRequests.hide</Code> takes <Code>{'"path":{"boardId":"…","prId":"…"}'}</Code>, and{" "}
        <Code>publish.revoke</Code> takes <Code>reference</Code> where the reference writes <Code>{"{id}"}</Code>. A wrong name stops
        with <Code>INVALID_INPUT</Code> (exit 2) before any request. Its <Code>issues</Code> say where the input is wrong without
        repeating your values: each gives the part (<Code>location</Code>), the property (<Code>pointer</Code>, naming the missing
        one for <Code>required</Code>) and the rule that failed (<Code>keyword</Code>). Sending <Code>pullRequestId</Code> gives:
      </P>
      <Pre>{`{"version":1,"error":{"code":"INVALID_INPUT","exitCode":2,"operationId":"boardPullRequests.hide","issues":[{"location":"path","pointer":"/prId","keyword":"required"}],"outcomeUnknown":false}}`}</Pre>
      <P>
        A missing part of the input is named the same way, with <Code>location</Code> <Code>input</Code>:{" "}
        <Code>{"filestor call boards.create --input '{}' --confirm"}</Code> gives one issue for the missing{" "}
        <Code>Idempotency-Key</Code> header and one for{" "}
        <Code>{'{"location":"input","pointer":"/body","keyword":"required"}'}</Code>. Without <Code>--confirm</Code>, the same
        command stops first with <Code>CONFIRMATION_REQUIRED</Code> (exit 4) and doesn&apos;t check the input (see{" "}
        <InlineLink href="#confirm">Confirm writes</InlineLink>). A value outside a fixed list (keyword{" "}
        <Code>enum</Code>) also gives <Code>allowedValues</Code>, the values the contract allows, when there are 16 or fewer. Sending{" "}
        <Code>{'"type":"folder"'}</Code> to <Code>files.create</Code> gives:
      </P>
      <Pre>{`{"location":"body","pointer":"/type","keyword":"enum","allowedValues":["file","directory"]}`}</Pre>
      <P>
        The input as a whole must be a JSON object, even an empty one. An array, string, number, <Code>true</Code>,{" "}
        <Code>false</Code> or <Code>null</Code>, such as <Code>--input &apos;[1]&apos;</Code>, gives one issue with keyword{" "}
        <Code>host-value</Code> and an empty <Code>pointer</Code>. A part that isn&apos;t an object, such as{" "}
        <Code>{'{"path":[1]}'}</Code>, gives keyword <Code>type</Code> at that part, and a part the input can&apos;t have, such as{" "}
        <Code>{'"extra":{}'}</Code>, gives <Code>additionalProperties</Code>:
      </P>
      <Pre>{`{"location":"input","pointer":"","keyword":"host-value"}`}</Pre>
      <P>
        Check the exact names in the <Code>input</Code> field of <Code>operations describe</Code>, which lists each part the
        operation takes and the names inside it:
      </P>
      <Pre>{`filestor operations describe boardPullRequests.hide | jq .input`}</Pre>
      <Pre>{`{
  "path": { "required": true, "properties": ["boardId", "prId"], "requiredProperties": ["boardId", "prId"] },
  "headers": { "required": true, "properties": ["Idempotency-Key"], "requiredProperties": ["Idempotency-Key"] }
}`}</Pre>
      <P>
        The CLI checks your input against the operation&apos;s contract before it sends anything. So some input the API would refuse
        with a 400 or 422 (see <InlineLink href="/docs/api#errors">Errors</InlineLink>) stops here with <Code>INVALID_INPUT</Code>{" "}
        (exit 2) instead, and the API&apos;s code never appears. On <Code>boardIssues.list</Code>, <Code>{'"state":"bogus"'}</Code>{" "}
        fails locally with <Code>keyword</Code> <Code>pattern</Code> and <Code>{'"sort":"bogus"'}</Code> with <Code>enum</Code>, where
        the API answers 400 <Code>BOARD_INVALID_QUERY</Code> and 422. In <Code>boardIssues.update</Code>,{" "}
        <Code>{'"set":{"state":"bogus"}'}</Code> fails with <Code>enum</Code> at <Code>/set/state</Code>, where the API answers 400{" "}
        <Code>BOARD_INVALID_INPUT</Code>. A value the contract allows but the server refuses still reaches the API and comes back as an{" "}
        <Code>HTTP</Code> error with the server&apos;s code: on <Code>boardIssues.list</Code>, <Code>{'"limit":500'}</Code> gives 400{" "}
        <Code>BOARD_INVALID_QUERY</Code>, an <Code>assignee</Code> other than <Code>me</Code>, <Code>unassigned</Code> or a member
        ID (a UUID), such as <Code>{'"assignee":"nobody"'}</Code>, gives 400 <Code>BOARD_INVALID_QUERY</Code>, and a made-up{" "}
        <Code>cursor</Code> gives 400 <Code>BOARD_INVALID_CURSOR</Code>. A well-formed member ID that names no one who can be
        assigned isn&apos;t an error: the list is empty.
      </P>
      <P>
        A <Code>pattern</Code> issue also gives <Code>expected</Code>, a fixed description of what the contract&apos;s pattern admits.
        It never repeats the pattern or your value. For the comma-separated <Code>state</Code> and <Code>priority</Code> filters of{" "}
        <Code>boardIssues.list</Code> and <Code>boards.getWorkSummary</Code>, it also gives the list&apos;s members as{" "}
        <Code>allowedValues</Code>. <Code>{'"state":"bogus"'}</Code> gives:
      </P>
      <Pre>{`{"location":"query","pointer":"/state","keyword":"pattern","expected":"one or more of allowedValues, separated by commas","allowedValues":["backlog","todo","in_progress","done","canceled"]}`}</Pre>
      <P>
        Other <Code>expected</Code> texts include <Code>a date as YYYY-MM-DD</Code> (<Code>{'"closedSince":"yesterday"'}</Code>),{" "}
        <Code>a whole number as 1 to 4 decimal digits of text</Code> (<Code>{'"limit":12345'}</Code>) and{" "}
        <Code>a UUID: 8-4-4-4-12 hexadecimal digits</Code> for an ID that isn&apos;t one.
      </P>
      <P>
        The CLI also refuses some text locally that the server would refuse with a 400, so these never reach the API:
      </P>
      <GuideList>
        <li>An issue title that is blank or has a line break, in <Code>boardIssues.create</Code> or <Code>boardIssues.update</Code>&apos;s <Code>set.title</Code>: <Code>pattern</Code>, with <Code>expected</Code> <Code>one line with at least one non-space character</Code>.</li>
        <li>A blank comment body (<Code>boardComments.create</Code>, <Code>boardComments.update</Code>), board name (<Code>boards.create</Code>) or token name (<Code>apiToken.owned.rename</Code>): <Code>pattern</Code>, with <Code>expected</Code> <Code>text with at least one non-space character</Code>.</li>
        <li>A comment body over 16,384 characters or an issue description over 65,536: <Code>maxLength</Code>.</li>
        <li>An <Code>expiresInSeconds</Code> for <Code>shares.create</Code> or <Code>publish.create</Code> other than <Code>3600</Code>, <Code>86400</Code>, <Code>604800</Code>, <Code>2592000</Code> or <Code>null</Code>: <Code>enum</Code>, with those five as <Code>allowedValues</Code>.</li>
      </GuideList>
      <P>
        The server&apos;s own limits count UTF-8 bytes and characters after trimming, which the CLI doesn&apos;t check, so text inside
        the local limits can still get 400 <Code>BOARD_INVALID_INPUT</Code>: 16,384 characters of a non-Latin script are more than
        16,384 bytes, and a title may have 240 characters after its surrounding spaces are trimmed. Because the CLI checks the input
        before sending, such input stops with <Code>INVALID_INPUT</Code> even for a token without the operation&apos;s scope, which
        the API would have answered with 403 <Code>INSUFFICIENT_SCOPE</Code>. Fix the input, and the API then gives its answer.
      </P>
      <P>Read a board:</P>
      <Pre>{`filestor call boards.get --input '{"path":{"boardId":"<board id>"}}'`}</Pre>
      <P>
        Comment on an issue. Board writes need a fresh <Code>Idempotency-Key</Code>, and a write needs <Code>--confirm</Code>:
      </P>
      <Pre>{`jq -n --arg key "$(uuidgen)" '{
  path: { boardId: "<board id>", issueId: "<issue id>" },
  headers: { "Idempotency-Key": $key },
  body: { body: "The build passed." }
}' | filestor call boardComments.create --input - --confirm`}</Pre>
      <P>
        The CLI never resends a write by itself. If a write times out, send the same input again with the same key: the server
        runs it once (see <InlineLink href="/docs/api#idempotency">Idempotency keys</InlineLink>).
      </P>

      <H2 id="sensitive-input">Sensitive input</H2>
      <P>
        An operation whose input carries a credential or personal data refuses inline <Code>--input</Code> with{" "}
        <Code>INLINE_INPUT_REFUSED</Code> (exit 2) before reading it, so the value stays out of your shell history and process list.
        Use <Code>--input @file</Code> or <Code>--input -</Code>. Most such operations need a browser session or a person in a
        browser, so a token can&apos;t call them at all. These are the ones a token, or no credential, can run:
      </P>
      <Table head={["Input", "Operations"]} rows={CLI_SENSITIVE_INPUT} />
      <P>
        For any operation, <Code>operations check</Code> reports this as <Code>inlineInputRefused</Code>:
      </P>
      <Pre>{`filestor operations check auth.isUsernameAvailable | jq .inlineInputRefused`}</Pre>
      <P>
        The refusal&apos;s <Code>message</Code> is a fixed hint that names no input:
      </P>
      <Pre>{`{"version":1,"error":{"code":"INLINE_INPUT_REFUSED","exitCode":2,"operationId":"auth.isUsernameAvailable","message":"This operation takes sensitive input, which is never accepted inline on the command line. Pass the same JSON with --input @<file> or on stdin with --input -.","outcomeUnknown":false}}`}</Pre>

      <H2 id="output">Output and exit codes</H2>
      <P>
        A success prints one JSON envelope on standard output. <Code>result</Code> holds the response&apos;s status and its data, and{" "}
        <Code>mode</Code> is the credential the call sent: <Code>apiToken</Code> when it sent your token, and <Code>none</Code> when it
        sent none. An operation that takes no token, such as <Code>system.health</Code>, never sends it, so it reports{" "}
        <Code>none</Code> even with <Code>FILESTOR_API_TOKEN</Code> set. <Code>operations check</Code> still reports the mode your
        settings select, <Code>apiToken</Code> whenever a token is set.
      </P>
      <Pre>{`{"version":1,"operationId":"system.health","mode":"none","result":{"kind":"data","status":200,"data":{"status":"ok"},"headers":{}},"outcome":null,"partialFailure":null,"projection":{"omitted":[]},"capture":null}`}</Pre>
      <P>
        With <InlineLink href="/docs/agents/your-context">Your Context</InlineLink> or{" "}
        <InlineLink href="/docs/agents/team-context">Team Context</InlineLink> enabled, a CLI that supports
        agent instructions can pause with exit 8 and <Code>AGENT_CONTEXT_REQUIRED</Code> on standard output.
        The operation has not run. Review the private <Code>items</Code> in order and adjust the request if needed.
        Set <Code>FILESTOR_CONTEXT_REVISION</Code> to the returned <Code>revision</Code> for the next command.
        Follow team guidance before personal preferences. Discard prior guidance on an empty challenge.
        Review again if the instructions change. Stop if the client cannot display the instructions.
      </P>
      <P>
        A failure prints nothing on standard output and one JSON error envelope on standard error. Every error, from any command,
        has <Code>version</Code> 1 and these members in <Code>error</Code>: first <Code>code</Code>, <Code>exitCode</Code> and{" "}
        <Code>operationId</Code>, which is <Code>null</Code> unless the error concerns one operation from the catalog, then the
        code&apos;s own members, and last <Code>outcomeUnknown</Code>, which is <Code>false</Code> when nothing was sent. Branch on
        the exit code:
      </P>
      <Table head={["Exit", "Meaning"]} rows={exitCodes} />
      <P>
        A command line the CLI can&apos;t use stops with <Code>USAGE</Code> (exit 2), and its <Code>usage</Code> lists the forms of the
        command you named. When a flag caused it, the error also gives <Code>reason</Code> and <Code>flag</Code>:{" "}
        <Code>missing</Code> for a required flag or a flag&apos;s value that is absent, <Code>invalid</Code> for a value that is out of
        range or malformed, or a flag given twice, and <Code>unknown</Code> for an argument the command doesn&apos;t take.{" "}
        <Code>flag</Code> is the CLI&apos;s own spelling of one of its flags, never your text, so an argument that is no{" "}
        <Code>filestor</Code> flag at all, such as <Code>--token</Code>, gives <Code>reason</Code> alone. A word that names no command,
        such as <Code>filestor bogus</Code>, also gives <Code>reason</Code> <Code>unknown</Code>. In <Code>skill install</Code> and{" "}
        <Code>skill uninstall</Code>, an unknown skill name gives <Code>reason</Code> <Code>unknown</Code> with{" "}
        <Code>argument</Code> <Code>skill</Code> and <Code>skills</Code>, the names the package ships, and a <Code>--target</Code>{" "}
        off the list gives <Code>targets</Code>, the valid ones. A missing argument, or a flag where one should be, gives{" "}
        <Code>reason</Code> <Code>missing</Code> with <Code>argument</Code>, its name from the usage form:{" "}
        <Code>operation-id</Code>, <Code>board-id</Code>, <Code>issue-id</Code> or <Code>skill</Code>. For example,{" "}
        <Code>filestor board context &lt;board-id&gt;</Code> without the issue gives <Code>{'"reason":"missing","argument":"issue-id"'}</Code>.
        A missing command word is named the same way: <Code>filestor</Code> alone gives <Code>argument</Code>{" "}
        <Code>command</Code>, and <Code>filestor board</Code>, <Code>filestor operations</Code> or <Code>filestor skill</Code> alone
        gives <Code>subcommand</Code>, with <Code>usage</Code> listing the commands you can add. A flag in that place, such as{" "}
        <Code>filestor board --retry</Code>, is still <Code>reason</Code> <Code>unknown</Code>. Values are never printed. Leaving out an image upload&apos;s key gives:
      </P>
      <Pre>{`{"version":1,"error":{"code":"USAGE","exitCode":2,"operationId":null,"reason":"missing","flag":"--idempotency-key","usage":["filestor board upload-image <board-id> <issue-id> --file <local> --idempotency-key <uuid> [--name <filename>] --confirm [--timeout-ms <n>]"],"outcomeUnknown":false}}`}</Pre>
      <P>
        An API refusal has <Code>code</Code> <Code>HTTP</Code>, the HTTP <Code>status</Code> and the server&apos;s{" "}
        <Code>serverCode</Code>, such as <Code>BOARD_INVALID_INPUT</Code>. Its exit code follows the status: 3 for 401, 4 for 402
        and 403 (such as <Code>INSUFFICIENT_SCOPE</Code>), 8 for <Code>ACTION_REAUTH_REQUIRED</Code>, and 5 for every other status. Its <Code>message</Code> is a fixed text from the API contract or a generic one such as{" "}
        <Code>HTTP 400</Code>, never the server&apos;s own explanation: some server messages repeat paths or input, so the CLI withholds
        them on purpose. To read one, for example to see which expected revision a 400 says is missing, send the same request with
        curl. For a write, do that right away only when <Code>outcomeUnknown</Code> is <Code>false</Code>, so you know the first
        attempt had no effect. When it&apos;s <Code>true</Code>, as for 400 <Code>BOARD_INVALID_INPUT</Code>, check first:
      </P>
      <GuideList>
        <li>Read the resource. For an update, <Code>boardIssues.get</Code> should show the same <Code>revisions</Code> you sent in <Code>expected</Code>; for a create, the new issue, comment or board shouldn&apos;t be there.</li>
        <li>If nothing changed, send the same request over HTTP with the same <Code>Idempotency-Key</Code> and the same body. The answer&apos;s <Code>error</Code> is the server&apos;s message.</li>
      </GuideList>
      <P>
        This is safe because the server doesn&apos;t store a refusal: a write refused before it changed anything leaves no record of
        its key, so the resend runs again and, with nothing changed, is refused with the same message. If the first attempt did run after all, the same key
        replays its result instead of running it twice (see <InlineLink href="/docs/api#idempotency">Idempotency keys</InlineLink>).
        For <Code>boardIssues.update</Code>, with the CLI input in <Code>input.json</Code>:
      </P>
      <Pre>{`curl -sS -X PATCH "$FILESTOR_BASE_URL/api/boards/<board id>/issues/<issue id>" \\
  -H "Authorization: Bearer $FILESTOR_API_TOKEN" \\
  -H "Idempotency-Key: $(jq -r '.headers["Idempotency-Key"]' input.json)" \\
  -H "Content-Type: application/json" \\
  -d "$(jq -c .body input.json)" | jq -r .error
Missing expected revision for priority`}</Pre>
      <P>
        Sign-in operations the CLI can run without a token answer some errors with a fixed code and message, and the CLI gives both
        as <Code>serverCode</Code> and <Code>message</Code>: <Code>auth.isUsernameAvailable</Code> answers 422 with{" "}
        <Code>INVALID_USERNAME</Code>, <Code>USERNAME_TOO_SHORT</Code> or <Code>USERNAME_TOO_LONG</Code>;{" "}
        <Code>auth.requestPasswordReset</Code> 400 with <Code>RESET_PASSWORD_DISABLED</Code>; <Code>auth.resetPassword</Code> 400
        with <Code>INVALID_TOKEN</Code>, <Code>PASSWORD_TOO_SHORT</Code> or <Code>PASSWORD_TOO_LONG</Code>; and{" "}
        <Code>auth.resetPasswordRecovery</Code> those, <Code>PASSWORD_RESET_INVALID_INPUT</Code>, or 500{" "}
        <Code>PASSWORD_RESET_UNAVAILABLE</Code>. A username that isn&apos;t valid gives:
      </P>
      <Pre>{`{"version":1,"error":{"code":"HTTP","exitCode":5,"operationId":"auth.isUsernameAvailable","status":422,"serverCode":"INVALID_USERNAME","message":"Username is invalid","retryAfterMs":null,"outcomeUnknown":false}}`}</Pre>
      <P>
        <Code>outcomeUnknown</Code> says whether the request might have taken effect. It is <Code>false</Code> for a refusal before
        any request, a refused read, and a refusal the server always sends before changing anything, such as 403{" "}
        <Code>INSUFFICIENT_SCOPE</Code>, 400 <Code>MIXED_CREDENTIALS</Code> or 409 <Code>BOARD_FIELD_CONFLICT</Code>, even when the
        operation is a write. For other failures of a write, including 400 <Code>BOARD_INVALID_INPUT</Code>, a 5xx or a timeout, it
        is <Code>true</Code>: the write may have run. Read the resource to check, or, for a write that takes an{" "}
        <Code>Idempotency-Key</Code>, send it again with the same key, which the server runs only once.
      </P>
      <P>
        Some write refusals keep <Code>outcomeUnknown</Code> <Code>true</Code> on purpose, even when nothing changed, such as 409{" "}
        <Code>IDEMPOTENCY_KEY_REUSED</Code>, 409 <Code>BOARD_ARCHIVED</Code>, 409 <Code>BOARD_ISSUE_ARCHIVED</Code> and 404s such as{" "}
        <Code>BOARD_ISSUE_NOT_FOUND</Code>. The rule is per code: a code counts as known only when every place the server raises it
        answers before any effect, and these codes are also raised after one in some operations, for example after an image
        upload&apos;s idempotency check, a GitHub call, or a re-read after a committed change. The CLI can&apos;t tell which place
        answered, so it doesn&apos;t claim the write had no effect. Read the resource to see whether the change is there before you
        act. Don&apos;t resend after <Code>IDEMPOTENCY_KEY_REUSED</Code> with the same key: it belongs to an earlier request with a
        different input, so it refuses again. Check first, then send with a new key only if the change isn&apos;t there.
      </P>
      <P>
        A stale revision, 409 <Code>BOARD_FIELD_CONFLICT</Code> or <Code>BOARD_SETTINGS_CONFLICT</Code>, adds <Code>conflict</Code>{" "}
        with the names of the fields that changed and their current revisions, but not their current values (see{" "}
        <InlineLink href="/docs/api#revisions">Revisions</InlineLink>). Read the issue or comment again to see what changed:
      </P>
      <Pre>{`{"version":1,"error":{"code":"HTTP","exitCode":5,"operationId":"boardIssues.update","status":409,"serverCode":"BOARD_FIELD_CONFLICT","message":"HTTP 409","retryAfterMs":null,"conflict":{"fields":{"priority":{"revision":"2"}}},"outcomeUnknown":false}}`}</Pre>
      <P>
        <Code>boardIssues.move</Code> checks <Code>expectedStateRev</Code> and <Code>expectedOrderRev</Code> as a pair, so its 409
        always lists both <Code>state</Code> and <Code>order</Code> with their current revisions, whichever one was stale. Send both
        back on the next move:
      </P>
      <Pre>{`"conflict":{"fields":{"state":{"revision":"3"},"order":{"revision":"2"}}}`}</Pre>
      <P>
        A comment has one revision, its <Code>bodyRev</Code>, which you send as <Code>expectedBodyRev</Code>. When{" "}
        <Code>boardComments.update</Code> sends a stale one, the 409 <Code>BOARD_FIELD_CONFLICT</Code> names the field{" "}
        <Code>body</Code>, so the comment&apos;s current revision is <Code>conflict.fields.body.revision</Code>. Read the comment
        again with <Code>boardComments.get</Code> before you send it back:
      </P>
      <Pre>{`"conflict":{"fields":{"body":{"revision":"2"}}}`}</Pre>
      <P>
        When <Code>boardComments.markAnswered</Code> names a question that a newer one replaced, the 409{" "}
        <Code>BOARD_QUESTION_CHANGED</Code> error has <Code>{'"conflict":{"openQuestionCommentId":"…"}'}</Code>: the ID of the open
        question, and nothing else from it. Nothing changed (<Code>outcomeUnknown</Code> is <Code>false</Code>), so mark that one
        answered instead if that&apos;s what you mean.
      </P>

      <H2 id="error-codes">Error codes</H2>
      <P>
        Every error the CLI prints has one of these <Code>code</Code>s, with the exit code shown. A failure after the server already
        did the work carries <Code>performed: true</Code> and exits 1, whatever its code: don&apos;t repeat a write after it. Exit 7 is
        not an error: it&apos;s a success envelope with <Code>partialFailure</Code> <Code>true</Code>, from a bulk delete.
      </P>
      <Table head={["Code", "Exit", "Meaning"]} rows={CLI_ERROR_CODES} />

      <H2 id="confirm">Confirm writes</H2>
      <P>
        Operations that change something need <Code>--confirm</Code>, or they stop with <Code>CONFIRMATION_REQUIRED</Code> (exit 4)
        before any request. That includes a few <Code>GET</Code> requests that also change something on the server, such as{" "}
        <InlineLink href="/docs/api/billing#get-subscription">reading the subscription</InlineLink>. Reads refuse the
        flag with <Code>CONFIRM_NOT_ADMITTED</Code> (exit 2). <Code>--confirm</Code> acknowledges the change; it grants no permission.
        A refusal that no flag can cure comes first, so <Code>call</Code> without flags gives the refusal{" "}
        <Code>operations check</Code> reports: <Code>TRANSFER_COMMAND_REQUIRED</Code> for an upload, and{" "}
        <Code>CAPTURE_UNAVAILABLE</Code> for an operation that needs <Code>--capture</Code> when capture can&apos;t be used (see
        below).
      </P>

      <H2 id="capture">Capture secrets</H2>
      <P>
        A few results hold a secret, such as the link of a new share. The CLI doesn&apos;t print those. Operations that return one need{" "}
        <Code>--capture</Code>, and a few others whose results hold sensitive data accept it. With <Code>--capture</Code>, the full result
        goes to a new private file (mode 0600) in the directory <Code>FILESTOR_CAPTURE_DIR</Code> names, and the envelope gives only
        the file&apos;s name.
      </P>
      <Pre>{`mkdir -m 700 ~/.filestor-capture
export FILESTOR_CAPTURE_DIR="$HOME/.filestor-capture"`}</Pre>
      <P>
        <Code>FILESTOR_CAPTURE_DIR</Code> must be an absolute path: it starts with <Code>/</Code>, has no <Code>.</Code> or{" "}
        <Code>..</Code> parts and doesn&apos;t end with <Code>/</Code>. An empty value or any other path, such as a relative one or a{" "}
        <Code>~</Code> the shell didn&apos;t expand, is a configuration error: every command that reads your settings, with or without{" "}
        <Code>--capture</Code>, stops with <Code>INVALID_CONFIG</Code> (exit 2) before any request, with <Code>variable</Code>{" "}
        <Code>FILESTOR_CAPTURE_DIR</Code> and <Code>reason</Code> <Code>invalid</Code>. Unset the variable rather than leaving it empty.
      </P>
      <P>
        The directory must also pass safety rules: it must exist and be yours, mode 0700, and not inside a directory others can write
        to, so <Code>/tmp</Code> and anything under it are refused. A path that fails one is <Code>CAPTURE_UNAVAILABLE</Code> (exit 4),
        with <Code>reason</Code> <Code>directory-refused</Code> and <Code>check</Code> naming the first rule that failed, such as{" "}
        <Code>unavailable</Code> for a directory that doesn&apos;t exist, <Code>owner</Code> or <Code>mode</Code> for the directory
        itself, and <Code>ancestor-owner</Code> or <Code>ancestor-mode</Code> for a directory above it. These rules are checked only
        when a command captures, or when <Code>operations check</Code> reports on an operation that needs <Code>--capture</Code>.
        Capture isn&apos;t available on Windows.
      </P>
      <P>
        An operation that needs <Code>--capture</Code>, such as <Code>shares.create</Code>, stops with{" "}
        <Code>CAPTURE_UNAVAILABLE</Code> (<Code>directory-not-configured</Code>) when <Code>FILESTOR_CAPTURE_DIR</Code> isn&apos;t
        set, before it asks for <Code>--confirm</Code> or <Code>--capture</Code>. With the directory set, it asks for{" "}
        <Code>--confirm</Code> (<Code>CONFIRMATION_REQUIRED</Code>) and then <Code>--capture</Code> (<Code>CAPTURE_REQUIRED</Code>).
      </P>
      <P>
        For an operation that needs <Code>--capture</Code>, <Code>operations check</Code> answers{" "}
        <Code>admitted-pending-capture</Code> when every check it can make without calling has passed, the directory included. Its{" "}
        <Code>admissionNote</Code> says what is still pending: creating the capture file, reading your input and writing the result
        after the server succeeds. Any of those can still fail, so only the call&apos;s own result is final.
      </P>

      <H2 id="safeguards">Safeguards</H2>
      <GuideList>
        <li>Personal data and credentials are projected out of the output. <Code>projection.omitted</Code> lists where a value was removed, never the value; <Code>--capture</Code> keeps the full result where an operation admits it.</li>
        <li>People&apos;s names are personal data, so <Code>boards.listAssignees</Code> prints each member&apos;s <Code>memberId</Code> without its <Code>name</Code> (<Code>projection.omitted</Code> names <Code>/items/*/name</Code>). To assign someone by name, narrow the list with <Code>query.q</Code>, part of the name, and use the <Code>memberId</Code> it returns; or rerun it with <Code>--capture</Code> and read the names in the capture file; or look the person up in the app.</li>
        <li>Free-form server text isn&apos;t echoed. Error envelopes carry fixed codes and statuses, never the server&apos;s message, your input values, the token, URLs or file paths.</li>
        <li>Input that carries a credential or personal data can&apos;t be passed inline: use <Code>--input @file</Code> or <Code>--input -</Code> (see <InlineLink href="#sensitive-input">which operations</InlineLink>).</li>
        <li>Binary results, such as file contents or a board image (<Code>boardAssets.download</Code>), need <Code>--output &lt;path&gt;</Code> and never go to standard output.</li>
        <li><Code>--retry</Code> works only on operations that are safe to repeat; <Code>operations check</Code> reports them as <Code>retrySafe</Code>.</li>
        <li>Steps that need a browser, such as signing in with Google or paying, stop with <Code>USER_ACTION_REQUIRED</Code> (exit 8).</li>
      </GuideList>
      <Callout>
        These safeguards protect your terminal and your agent&apos;s context. They aren&apos;t permissions: the server decides what the
        token may do.
      </Callout>

      <H2 id="more">More commands</H2>
      <P>
        Besides <Code>call</Code>, the CLI has commands for common jobs: <Code>filestor upload</Code> and{" "}
        <Code>filestor download</Code> for files, <Code>filestor list</Code> for a folder, <Code>filestor board context</Code> for an
        issue&apos;s working context for an agent, and <Code>filestor board upload-image</Code> to attach a PNG, JPEG or WebP image to an
        issue. File paths start with a storage root&apos;s <Code>path</Code>, such as <Code>r2://acme-files</Code>, never{" "}
        <Code>/</Code>: get the roots from <Code>filestor call roots.list</Code> (<Code>roots:read</Code>) and add{" "}
        <Code>/</Code>-separated names (see <InlineLink href="/docs/api/files">Files and search</InlineLink>). A path inside no root,
        such as <Code>/</Code>, is refused: with a token that has <Code>files:read</Code>, <Code>filestor list --path /</Code>{" "}
        fails with 403 and no <Code>serverCode</Code>. The scope is checked first, so a token without <Code>files:read</Code>{" "}
        gets 403 <Code>INSUFFICIENT_SCOPE</Code> for that path as for any other.
      </P>
      <Pre>{`filestor call roots.list
filestor list --path r2://acme-files/projects`}</Pre>
      <P>
        <Code>filestor list --help</Code>, <Code>upload --help</Code> and <Code>download --help</Code> say the same about{" "}
        <Code>--path</Code> and <Code>--target-dir</Code>. <Code>list --sort</Code> takes <Code>name</Code>, <Code>size</Code>,{" "}
        <Code>modified</Code> or <Code>type</Code>, and <Code>--order</Code> takes <Code>asc</Code> or <Code>desc</Code>.{" "}
        <Code>--page-size</Code> takes 1 to 500 entries per page (the server&apos;s default is 200), and <Code>--max-pages</Code>{" "}
        1 to 100,000 pages (default 1,000). A value outside its range stops with <Code>USAGE</Code> (exit 2), <Code>reason</Code>{" "}
        <Code>invalid</Code> and that <Code>flag</Code>, before any request; <Code>list --help</Code> gives the same ranges.
      </P>
      <P>
        The working context includes the issue&apos;s <Code>id</Code>, <Code>key</Code> and all eight{" "}
        <Code>revisions</Code>, so an agent can update, move, archive or restore the issue from it without reading the issue
        again. Unlike <Code>call</Code>, whose data is in <Code>result.data</Code>, <Code>board context</Code> prints the context
        as <Code>result</Code> itself, with no <Code>data</Code> member: <Code>result.issue.id</Code> and{" "}
        <Code>result.issue.revisions</Code> are the write handles, <Code>result.openQuestion.commentId</Code> names the open
        question (<Code>openQuestion</Code> is <Code>null</Code> when there is none), and <Code>result.comments</Code> holds the
        newest comments. <Code>filestor board context --help</Code> says the same.
      </P>
      <Pre>{`filestor board context "<board id>" "<issue id>" | jq '.result.issue.revisions'
filestor board context "<board id>" "<issue id>" | jq -r '.result.openQuestion.commentId // empty'`}</Pre>
      <P>
        Uploads go through these commands: <Code>filestor call files.upload</Code> and <Code>boardAssets.upload</Code> stop
        with <Code>TRANSFER_COMMAND_REQUIRED</Code> (exit 2), with or without <Code>--confirm</Code>. An image upload needs a new UUID as its key. Keep the key: if the
        upload&apos;s outcome is unknown, run the same command with the same key, and the server answers with the first result.
      </P>
      <Pre>{`key=$(uuidgen)
filestor board upload-image "<board id>" "<issue id>" --file screenshot.png --idempotency-key "$key" --confirm`}</Pre>
      <P>
        <Code>board upload-image</Code> reads only the file&apos;s first bytes to set its type (<Code>image/png</Code>,{" "}
        <Code>image/jpeg</Code> or <Code>image/webp</Code>). That isn&apos;t a local image check: a file without one of those
        signatures, such as a text file named <Code>.png</Code>, is still sent, without a type, and the server decides. It refuses a
        non-image with 415 <Code>BOARD_IMAGE_UNSUPPORTED</Code> and a damaged or animated image with 422 <Code>BOARD_IMAGE_INVALID</Code>, after
        reserving an asset, so the error has <Code>{'"conflict":{"assetId":"…"}'}</Code>. A 413{" "}
        <Code>BOARD_IMAGE_TOO_LARGE</Code> names an asset only when the image was refused while decoding; a file refused by the
        size check, before anything is reserved, has no <Code>conflict</Code> and leaves nothing behind. Clean up only when the error
        names an asset, by deleting that failed upload:
      </P>
      <Pre>{`filestor call boardAssets.delete --confirm --input '{"path":{"boardId":"<board id>","issueId":"<issue id>","assetId":"<asset id>"}}'`}</Pre>
      <P>
        <Code>filestor board upload-image --help</Code> gives the same cleanup. A refusal that comes before anything is reserved,
        such as 409 <Code>BOARD_ARCHIVED</Code> on an archived board, has no <Code>conflict</Code> and leaves no asset, even though
        its <Code>outcomeUnknown</Code> is <Code>true</Code> (see{" "}
        <InlineLink href="/docs/api/boards#upload-image">Upload an image</InlineLink> for the list). After any other failure
        without <Code>conflict</Code>, such as a 5xx or a timeout, run the same command with the same key: the answer names the
        asset if one was reserved.
      </P>
      <P>
        Run <Code>filestor --help</Code> for every command your version has, and <Code>filestor &lt;command&gt; --help</Code> for one
        command&apos;s flags. The <InlineLink href="/docs/cookbook/api">API cookbook</InlineLink> shows whole tasks with curl.
      </P>
    </DocsArticle>
  );
}
