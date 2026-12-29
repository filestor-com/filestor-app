import { BOARD_NAME_MAX, BOARD_STATE_NAME_MAX, BOARD_STATES_MAX } from "@filestor/shared/boards";
import type { ApiArea, ApiField } from "./types";

const boardId: ApiField = { name: "boardId", type: "string", required: true, description: "The board's ID." };
const issueId: ApiField = { name: "issueId", type: "string", required: true, description: "The issue's ID (not its key)." };
const commentId: ApiField = { name: "commentId", type: "string", required: true, description: "The comment's ID." };
const limit: ApiField = { name: "limit", type: "integer", description: "Page size, 1–100 (default 50)." };
const cursor: ApiField = { name: "cursor", type: "string", description: "The `nextCursor` from the previous page." };
const settingsRev: ApiField = { name: "expectedSettingsRev", type: "string", required: true, description: "The board's current `settingsRev`." };
const archiveRev: ApiField = { name: "expectedArchiveRev", type: "string", required: true, description: "The issue's current `revisions.archive`." };
const bindingId: ApiField = { name: "bindingId", type: "string", required: true, description: "The GitHub binding's ID." };
const filters: ApiField[] = [
  { name: "state", type: "string", description: "Comma-separated state categories: `backlog`, `todo`, `in_progress`, `done`, `canceled`." },
  { name: "stateId", type: "string", description: "Comma-separated state IDs from Get a board's layout. A malformed ID is `400 BOARD_INVALID_QUERY`; an ID the board doesn't have lists nothing." },
  { name: "priority", type: "string", description: "Comma-separated priorities, `0`–`4`." },
  { name: "assignee", type: "string", description: "A member ID (a UUID), `me` or `unassigned`. Any other value is `400 BOARD_INVALID_QUERY`; an ID that names no assignable member lists nothing." },
  { name: "archived", type: "boolean", description: "`true` to include archived issues." },
  { name: "q", type: "string", description: "Text to search titles and descriptions for (up to 256 characters)." },
  { name: "closedSince", type: "date", description: "Only issues closed on or after this `YYYY-MM-DD` date." },
];

export const boardsArea: ApiArea = {
  slug: "boards",
  title: "Boards",
  blurb: "Boards, issues, comments, images, activity and linked GitHub work.",
  intro:
    "A board is a simple issue tracker: issues move through its states, each in one of five categories (Backlog, Todo, In progress, Done, Canceled). " +
    "An issue's `state` is its category and `stateId` names its state; Get a board's layout lists the states. Issues have a key such as `WEB-12`. A token can read and work on boards its user can reach, and the user's workspace role still " +
    "applies on every request: viewers can read, editors can also work on issues, and managing boards needs an owner or admin. " +
    "The first six groups each cover one domain of the command-line tool's operation IDs, with the same operations: Boards is `boards` " +
    "(so `boards.listAssignees`, `boards.listActivity`, `boards.getWorkSummary`, `boards.getLayout`, `boards.replaceStates` and `boards.setDefaultView` are here), Issues `boardIssues`, " +
    "Comments and questions `boardComments`, Images `boardAssets`, Pull requests `boardPullRequests` and GitHub repositories `boardGitHub`. " +
    "An ID that names nothing returns the 404 of the thing it names, whether or not it looks like an ID: under an issue you can read, " +
    "a comment ID of `null` or an unknown UUID is 404 `BOARD_COMMENT_NOT_FOUND`, and an image ID 404 `BOARD_ASSET_NOT_FOUND`. " +
    "`BOARD_ISSUE_NOT_FOUND` means the issue ID itself is wrong. Workspace ticket links are available through HTTP outside the current CLI.",
  prefixes: ["/api/boards"],
  groups: [
    {
      id: "boards",
      title: "Boards",
      intro:
        "Renaming a board, changing who can read it and deleting it are available only in the app. " +
        "Activity rows, here and in Issues, record what changed and who changed it, never the old values.",
      endpoints: [
        {
          id: "list-boards", method: "GET", path: "/api/boards", title: "List boards", scopes: ["boards:read"],
          summary: "Lists the boards the token's user can read, ordered by key.",
          query: [limit, cursor, { name: "archived", type: "boolean", description: "`true` also includes archived boards." }],
          response: "200 with `{ items: Board[], nextCursor }`. List items leave out `groupIds`; get a single board for them.",
        },
        {
          id: "get-board", method: "GET", path: "/api/boards/{boardId}", title: "Get a board", scopes: ["boards:read"],
          summary: "Returns one board, including what the caller may do on it (`capabilities`).",
          pathParams: [boardId], response: "200 with a Board.",
        },
        {
          id: "create-board", method: "POST", path: "/api/boards", title: "Create a board", scopes: ["boards:manage"], idempotent: true,
          summary: "Creates a board stored on one of the workspace's R2 storage roots. Needs a workspace owner or admin: anyone else gets 403 `BOARD_FORBIDDEN`.",
          body: [
            { name: "key", type: "string", required: true, description: "2–10 characters: an uppercase letter, then uppercase letters or digits. Unique in the workspace; issue keys start with it." },
            { name: "name", type: "string", required: true, description: `1–${BOARD_NAME_MAX} characters, after surrounding spaces are trimmed.` },
            { name: "readMode", type: "\"open\" | \"restricted\"", required: true, description: "`open`: every workspace member can read. `restricted`: viewers can read only through the listed groups; editors, admins and owners can still read it." },
            { name: "groupIds", type: "string[]", required: true, description: "Groups that can read a restricted board (up to 100). Use `[]` for an open board." },
            { name: "rootId", type: "string", required: true, description: "An R2 storage root the caller can manage; the board's data is stored there. Managing roots goes with the role, not the root: List roots and management access (`GET /api/roots/bootstrap`, scope `roots:read`) answers `canManage: true` for an owner or admin, who can then use any root it lists whose `provider` is `r2`. Pick one of those, or reuse an existing board's `rootId`. A root of another provider is 400 `BOARD_INVALID_INPUT` (\"This root can't store boards\"), and an ID that names no root in the workspace 400 `BOARD_INVALID_INPUT` (\"Unknown root\")." },
          ],
          exampleBody: { key: "WEB", name: "Website", readMode: "open", groupIds: [], rootId: "ROOT_ID" },
          response: "201 with the new Board.",
        },
        {
          id: "archive-board", method: "POST", path: "/api/boards/{boardId}/archive", title: "Archive a board", scopes: ["boards:manage"], idempotent: true,
          summary: "Archives a board: it becomes read-only and leaves the default list. Needs an owner or admin.",
          pathParams: [boardId], body: [settingsRev], exampleBody: { expectedSettingsRev: "3" },
          response: "200 with the Board.",
          notes: ["Archiving a board that's already archived returns 200 with the Board unchanged, without checking `expectedSettingsRev`."],
        },
        {
          id: "restore-board", method: "POST", path: "/api/boards/{boardId}/restore", title: "Restore a board", scopes: ["boards:manage"], idempotent: true,
          summary: "Restores an archived board.",
          pathParams: [boardId], body: [settingsRev], exampleBody: { expectedSettingsRev: "4" },
          response: "200 with the Board.",
          notes: ["Restoring a board that isn't archived returns 200 with the Board unchanged, without checking `expectedSettingsRev`."],
        },
        {
          id: "list-assignees", method: "GET", path: "/api/boards/{boardId}/assignees", title: "List assignable members", scopes: ["boards:read"],
          summary: "Lists the members who can be assigned issues on this board (members who can write to it). Needs an editor, admin or owner: a viewer gets 403 `BOARD_FORBIDDEN` even with `boards:read`.",
          pathParams: [boardId],
          query: [{ name: "q", type: "string", description: "Filter by name: members whose name contains this text, ignoring case." }, limit, cursor],
          response: "200 with `{ items: { memberId, name }[], nextCursor }`.",
          notes: ["The command-line tool leaves `name` out of each item, as personal data, and prints only `memberId`. To choose an assignee by name there, filter with `q` and use the `memberId` it returns, rerun `boards.listAssignees` with `--capture` to get the names in the capture file, or find the person in the app."],
        },
        {
          id: "board-activity", method: "GET", path: "/api/boards/{boardId}/activity", title: "List a board's activity", scopes: ["boards:read"],
          summary: "Lists recent work across the board, newest first.",
          pathParams: [boardId],
          query: [{ name: "origin", type: "string", description: "Only work done in the app (`session`), through the API (`token`) or by GitHub sync (`github_sync`)." }, limit, cursor],
          response: "200 with `{ items: FeedItem[], nextCursor }`, newest first.",
        },
        {
          id: "work-summary", method: "GET", path: "/api/boards/{boardId}/work-summary", title: "Get the work summary", scopes: ["boards:read"],
          summary: "Counts issues in progress whose last work came through the API, issues awaiting input, and issues with open or failing pull requests.",
          pathParams: [boardId], query: filters,
          response: "200 with `{ snapshotAt, work, pullRequests }`. `work` counts `inProgressLastViaToken` and `awaitingInput`; `pullRequests` counts `withOpenPrs` and `withFailingChecks`. Each group is `{ status: \"ok\", …counts }` or `{ status: \"error\", code }`; `pullRequests` is `{ status: \"not_applicable\" }` when the board has no linked GitHub repository.",
        },
        {
          id: "get-layout", method: "GET", path: "/api/boards/{boardId}/layout", title: "Get a board's layout", scopes: ["boards:read"],
          summary: "Lists the board's states in board order, with how many issues each holds, and the board's default view.",
          pathParams: [boardId],
          response: "200 with `{ rev, states, defaultView }`. Each state is `{ id, name, category, issueCount }`; `category` is one of the five categories and `issueCount` includes archived issues. `rev` changes when the states or the default view change. `defaultView` is `{ sort, filters }`, what the board's page shows when its link names no view: `{ sort: \"rank\", filters: {} }` until a manager sets one with Set a board's default view. A state removed since it was set drops out of its `filters.stateIds`.",
          notes: ["Every board starts with one state per category, whose ID is the category code: `backlog`, `todo`, `in_progress`, `done` and `canceled`."],
        },
        {
          id: "replace-states", method: "PUT", path: "/api/boards/{boardId}/states", title: "Replace a board's states", scopes: ["boards:manage"], idempotent: true,
          summary: "Adds, renames, reorders and removes the board's states (its columns) in one change. Needs an owner or admin. A removed state's issues, archived ones included, move to another state, keeping their places; each move shows in the issue's activity as a state change by the caller.",
          pathParams: [boardId],
          body: [
            { name: "expectedRev", type: "string", required: true, description: "The `rev` from Get a board's layout. If the states changed since, the request is 409 `BOARD_LAYOUT_CHANGED` and `conflict.rev` is the current one." },
            { name: "states", type: "{ id?, name, category }[]", required: true, description: `The board's states in their new order, at most ${BOARD_STATES_MAX} (more is 409 \`BOARD_LIMIT\`). A kept state gives its \`id\` and its own \`category\`, which can't change; a new state has no \`id\`. Names are 1–${BOARD_STATE_NAME_MAX} characters after surrounding spaces are trimmed, and unique on the board ignoring case. Every category keeps at least one state (400 \`BOARD_STATE_CATEGORY_EMPTY\`).` },
            { name: "removals", type: "{ id, moveTo }[]", required: true, description: "Every state left out of `states`, once each, with `moveTo`: a kept state (one with an `id` in `states`) that its issues move to. Use `[]` when nothing is removed." },
          ],
          exampleBody: {
            expectedRev: "1",
            states: [
              { id: "backlog", name: "Backlog", category: "backlog" }, { id: "todo", name: "Up next", category: "todo" },
              { id: "in_progress", name: "In progress", category: "in_progress" }, { name: "In review", category: "in_progress" },
              { id: "done", name: "Done", category: "done" }, { id: "canceled", name: "Canceled", category: "canceled" },
            ],
            removals: [],
          },
          response: "200 with the new layout, as Get a board's layout returns it. New states have generated IDs.",
          notes: [
            "Any other broken rule (an unknown `id`, a changed `category`, a state left out without a removal, a `moveTo` that isn't kept) is 400 `BOARD_INVALID_INPUT` and changes nothing. An archived board is 409 `BOARD_ARCHIVED`.",
            "An issue in a removed state moves to `moveTo`: its `stateId` and `state` (the new state's category) change and `revisions.state` advances, so a client holding the old revision gets 409 `BOARD_FIELD_CONFLICT` on its next state change.",
          ],
        },
        {
          id: "set-default-view", method: "PUT", path: "/api/boards/{boardId}/default-view", title: "Set a board's default view", scopes: ["boards:manage"], idempotent: true,
          summary: "Sets the sort and filters the board's page shows when its link names no view. Needs an owner or admin. It changes no issue; search is never part of it.",
          pathParams: [boardId],
          body: [
            { name: "expectedRev", type: "string", required: true, description: "The `rev` from Get a board's layout. If the layout changed since, the request is 409 `BOARD_LAYOUT_CHANGED` and `conflict.rev` is the current one." },
            { name: "sort", type: "\"rank\" | \"updated\"", required: true, description: "Board order or most recently updated first." },
            { name: "filters", type: "object", required: true, description: `Any of \`stateIds\` (state IDs the board has, at most ${BOARD_STATES_MAX}), \`priorities\` (\`0\`–\`4\`), \`assignee\` (a member ID, \`me\` or \`unassigned\`), \`archived\`, \`lastWorkedVia\` (\`session\` or \`token\`), \`awaitingInput\`, \`closedWithinDays\` (\`7\`, \`30\` or \`90\`: issues closed in the last that many days) and \`prRollup\`; the others take the values List issues takes. Leave a filter out, or use \`[]\` or \`false\`, for no filter. Use \`{}\` for none.` },
          ],
          exampleBody: { expectedRev: "1", sort: "updated", filters: { stateIds: ["todo", "in_progress"], assignee: "me" } },
          response: "200 with the new layout, as Get a board's layout returns it. Its `defaultView` lists only the filters that are on, lists sorted.",
          notes: [
            "Any other key in `filters`, `q` included, a value outside its filter's values or a state the board doesn't have is 400 `BOARD_INVALID_INPUT` and changes nothing. An archived board is 409 `BOARD_ARCHIVED`.",
            "`assignee: \"me\"` shows each person their own issues. `closedWithinDays` is rolling: the board resolves it to a `closedSince` date each time it shows the view, so a fixed `closedSince` date isn't accepted.",
          ],
        },
      ],
    },
    {
      id: "issues",
      title: "Issues",
      intro:
        "Each write names the revision it expects for every field it changes, so a stale write fails with 409 instead of " +
        "overwriting someone else's change. Read the current revisions from the issue's `revisions`: each starts at `\"1\"` and changes with every write to that field. " +
        "Board order is the order of issues within each state's column, as people arrange them.",
      endpoints: [
        {
          id: "list-issues", method: "GET", path: "/api/boards/{boardId}/issues", title: "List issues", scopes: ["boards:read"],
          summary: "Lists a board's issues in board order, with filters.",
          pathParams: [boardId],
          query: [
            ...filters,
            { name: "lastWorkedVia", type: "\"session\" | \"token\"", description: "Only issues last worked on in the app (`session`) or through the API (`token`)." },
            { name: "awaitingInput", type: "boolean", description: "`true`: only issues with an open question." },
            { name: "prRollup", type: "string", description: "Pull request filter: `open`, `failing` or `awaiting_review`. `merged_open_issue` matched only issues imported from GitHub and still open there; since imports were removed it matches none." },
            { name: "sort", type: "\"rank\" | \"updated\"", description: "Board order (default) or most recently updated first." },
            limit, cursor,
          ],
          exampleQuery: "state=todo,in_progress&assignee=me",
          response: "200 with `{ items: Issue[], nextCursor, total }`. `total` counts every matching issue.",
        },
        {
          id: "get-issue", method: "GET", path: "/api/boards/{boardId}/issues/{issueId}", title: "Get an issue", scopes: ["boards:read"],
          summary: "Returns one issue with its revisions.",
          pathParams: [boardId, issueId], response: "200 with an Issue.",
        },
        {
          id: "create-issue", method: "POST", path: "/api/boards/{boardId}/issues", title: "Create an issue", scopes: ["boards:write"], idempotent: true,
          summary: "Creates an issue at the end of its state's column.",
          pathParams: [boardId],
          body: [
            { name: "title", type: "string", required: true, description: "One line, 1–240 characters after surrounding spaces are trimmed, so not only spaces." },
            { name: "description", type: "string", description: "Markdown, up to 64 KiB of UTF-8." },
            { name: "state", type: "string", description: "A category: the issue starts in its first state in board order. With neither a category nor a state ID, the first Todo state." },
            { name: "stateId", type: "string", description: "A state from Get a board's layout. Given with a category, the two must agree (`400 BOARD_INVALID_INPUT`); a state the board doesn't have is 409 `BOARD_STATE_NOT_FOUND`." },
            { name: "priority", type: "integer", description: "0 None, 1 Urgent, 2 High, 3 Medium, 4 Low (default 0)." },
            { name: "assigneeMemberId", type: "string | null", description: "A member from List assignable members." },
            { name: "dueDate", type: "date | null", description: "`YYYY-MM-DD`." },
          ],
          exampleBody: { title: "Fix the sign-in redirect", state: "todo", priority: 2 },
          response: "201 with the new Issue.",
        },
        {
          id: "update-issue", method: "PATCH", path: "/api/boards/{boardId}/issues/{issueId}", title: "Update an issue", scopes: ["boards:write"], idempotent: true,
          summary: "Changes any of an issue's fields. Every field in `set` needs its expected revision in `expected`.",
          pathParams: [boardId, issueId],
          body: [
            { name: "set", type: "object", required: true, description: "The new values: any of `title`, `description`, `state`, `stateId`, `priority`, `assigneeMemberId`, `dueDate`. `state` alone moves the issue to the first state of that category, or keeps its state if it is already in that category." },
            { name: "expected", type: "object", required: true, description: "For each field in `set`, the same key with its current revision from `revisions`. The key is always the `set` key: `expected.assigneeMemberId` takes the value of `revisions.assignee`, and `expected.stateId` that of `revisions.state`." },
          ],
          exampleBody: { set: { priority: 1, assigneeMemberId: "MEMBER_ID" }, expected: { priority: "2", assigneeMemberId: "1" } },
          response: "200 with the updated Issue.",
          notes: ["Changing `state` here keeps the issue's place in the board's order; use Move an issue to choose its position in the new column."],
        },
        {
          id: "move-issue", method: "POST", path: "/api/boards/{boardId}/issues/{issueId}/move", title: "Move an issue", scopes: ["boards:write"], idempotent: true,
          summary: "Moves an issue to a state and position: before another issue, or to the end of the column.",
          pathParams: [boardId, issueId],
          body: [
            { name: "state", type: "string", description: "The target category: its first state in board order, or the issue's own state if it is already in that category." },
            { name: "stateId", type: "string", description: "The target state. Give `state`, `stateId` or both; both must agree." },
            { name: "beforeIssueId", type: "string | null", required: true, description: "An active issue in the target state to place it before, or `null` for the end." },
            { name: "expectedStateRev", type: "string", required: true, description: "`revisions.state`." },
            { name: "expectedOrderRev", type: "string", required: true, description: "`revisions.order`." },
          ],
          exampleBody: { state: "in_progress", beforeIssueId: null, expectedStateRev: "1", expectedOrderRev: "1" },
          response: "200 with the moved Issue.",
          notes: [
            "The two revisions are checked as a pair: a stale `expectedStateRev` or `expectedOrderRev` is 409 `BOARD_FIELD_CONFLICT` whose `conflict.fields` always has both `state` and `order` with their current revisions, whichever one was stale. `order` has no value: its `value` is always `null`.",
          ],
        },
        {
          id: "archive-issue", method: "POST", path: "/api/boards/{boardId}/issues/{issueId}/archive", title: "Archive an issue", scopes: ["boards:write"], idempotent: true,
          summary: "Archives an issue. Archived issues are hidden unless a list asks for them.",
          pathParams: [boardId, issueId], body: [archiveRev], exampleBody: { expectedArchiveRev: "1" },
          response: "200 with the Issue.",
          notes: ["Archiving an issue that's already archived returns 200 with the Issue unchanged, without checking `expectedArchiveRev`, so a stale revision isn't a 409 then."],
        },
        {
          id: "restore-issue", method: "POST", path: "/api/boards/{boardId}/issues/{issueId}/restore", title: "Restore an issue", scopes: ["boards:write"], idempotent: true,
          summary: "Restores an archived issue.",
          pathParams: [boardId, issueId], body: [archiveRev], exampleBody: { expectedArchiveRev: "2" },
          response: "200 with the Issue.",
          notes: ["Restoring an issue that isn't archived returns 200 with the Issue unchanged, without checking `expectedArchiveRev`."],
        },
        {
          id: "issue-activity", method: "GET", path: "/api/boards/{boardId}/issues/{issueId}/activity", title: "List an issue's activity", scopes: ["boards:read"],
          summary: "Lists an issue's history, oldest first.",
          pathParams: [boardId, issueId], query: [limit, cursor],
          response: "200 with `{ items: Activity[], nextCursor }`.",
        },
      ],
    },
    {
      id: "comments",
      title: "Comments and questions",
      intro:
        "A comment can be a plain comment or a question. An issue has at most one open question, which shows as " +
        "awaiting input until someone other than its author replies, or someone marks it answered. A question's `question` says how it closed: " +
        "`state`, `reason` (`reply`, `marked` or `replaced`), `resolvedAt` and `resolvedBy` (see Comment). Only a comment's author can edit it. " +
        "Redacting a comment is available only in the app.",
      endpoints: [
        {
          id: "list-comments", method: "GET", path: "/api/boards/{boardId}/issues/{issueId}/comments", title: "List comments", scopes: ["boards:read"],
          summary: "Lists an issue's comments.",
          pathParams: [boardId, issueId],
          query: [limit, cursor, { name: "order", type: "\"asc\" | \"desc\"", description: "Oldest first (default) or newest first." }],
          response: "200 with `{ items: Comment[], nextCursor }`.",
        },
        {
          id: "get-comment", method: "GET", path: "/api/boards/{boardId}/issues/{issueId}/comments/{commentId}", title: "Get a comment", scopes: ["boards:read"],
          summary: "Returns one comment.", pathParams: [boardId, issueId, commentId], response: "200 with a Comment.",
        },
        {
          id: "create-comment", method: "POST", path: "/api/boards/{boardId}/issues/{issueId}/comments", title: "Add a comment", scopes: ["boards:write"], idempotent: true,
          summary: "Adds a comment or asks a question. Asking a new question replaces the issue's open one.",
          pathParams: [boardId, issueId],
          body: [
            { name: "body", type: "string", required: true, description: "Markdown, 1–16,384 bytes, and not only spaces." },
            { name: "intent", type: "\"comment\" | \"question\"", description: "Default `comment`. Fixed once posted." },
          ],
          exampleBody: { body: "Which browsers does this affect?", intent: "question" },
          response: "201 with the new Comment. An issue holds up to 1,000 comments.",
        },
        {
          id: "edit-comment", method: "PATCH", path: "/api/boards/{boardId}/issues/{issueId}/comments/{commentId}", title: "Edit a comment", scopes: ["boards:write"], idempotent: true,
          summary: "Edits a comment. Only its author can.",
          pathParams: [boardId, issueId, commentId],
          body: [
            { name: "body", type: "string", required: true, description: "The new Markdown body, 1–16,384 bytes, and not only spaces." },
            { name: "expectedBodyRev", type: "string", required: true, description: "The comment's current `bodyRev`." },
          ],
          exampleBody: { body: "Which browsers and versions does this affect?", expectedBodyRev: "1" },
          response: "200 with the Comment.",
          notes: [
            "A stale `expectedBodyRev` returns 409 `BOARD_FIELD_CONFLICT` with the field `body`: `conflict.fields.body.revision` is the comment's current `bodyRev` and `conflict.fields.body.value` its current text. Nothing changes. The CLI keeps only `revision`, so read the comment again there.",
          ],
        },
        {
          id: "answer-question", method: "POST", path: "/api/boards/{boardId}/issues/{issueId}/questions/{commentId}/answer", title: "Mark a question answered", scopes: ["boards:write"], idempotent: true,
          summary: "Closes the issue's open question without replying.",
          pathParams: [boardId, issueId, commentId],
          response: "200 with the Issue.",
          notes: [
            "If the issue has no open question, for example because this one was already answered, it returns 200 with the Issue unchanged.",
            "If a newer question replaced this one, it returns 409 `BOARD_QUESTION_CHANGED`, and `conflict.openQuestionCommentId` names the open question. Nothing changes.",
          ],
        },
      ],
    },
    {
      id: "images",
      title: "Images",
      intro: "Issues and comments can embed images uploaded to the board. Image content is served only through the API, to callers who can read the board.",
      endpoints: [
        {
          id: "upload-image", method: "POST", path: "/api/boards/{boardId}/issues/{issueId}/assets", title: "Upload an image", scopes: ["boards:write"], idempotent: true,
          summary: "Uploads a PNG, JPEG or WebP image of up to 10 MiB (10,485,760 bytes) and 16 megapixels (16,000,000 pixels, width × height). Metadata such as location is stripped.",
          pathParams: [boardId, issueId], bodyType: "multipart",
          body: [{ name: "file", type: "file", required: true, description: "The image." }], exampleFile: "screenshot.png",
          headers: [{ name: "Board-Image-Sha256", type: "string", required: true, description: "The hex SHA-256 of the image bytes.", example: "$(sha256sum screenshot.png | cut -d' ' -f1)" }],
          response: "201 with `{ id, mediaType, byteSize, contentPath, metadataStripped }`. The server decodes the image and re-encodes it, with its orientation applied, in sRGB and without metadata, so `byteSize` is the stored image's size and can differ from your file's, larger or smaller. To show it in the issue's description or one of its comments, write `![alt text](board-image:<id>)`; the app renders only that form, and only for images of the same issue. `contentPath` is where Download an image serves it.",
          notes: [
            "Images use the board's R2 bucket. Filestor sets no total image quota per board or workspace.",
            "Send a filename and multipart `Content-Type` that match the image bytes, such as `shot.webp` and `image/webp`. The multipart parser can infer the file type from the extension. A WebP without an extension can return 415 `BOARD_IMAGE_UNSUPPORTED` even with the correct part header. Correct the filename and send a new request with a new idempotency key.",
            "When uploads are busy the server returns 429 `BOARD_IMAGE_BUSY` with `Retry-After`; retry with the same idempotency key.",
            "A file that isn't a PNG, JPEG or WebP image returns 415 `BOARD_IMAGE_UNSUPPORTED`, and a damaged or animated one 422 `BOARD_IMAGE_INVALID`, with `conflict.assetId`: the failed upload is kept as an image in state `failed`, so delete it with Delete an image.",
            "A file over 10 MiB returns 413 `BOARD_IMAGE_TOO_LARGE` before any image is reserved, with no `conflict.assetId` and nothing to delete. A 413 for an image refused while decoding comes after the reservation and has `conflict.assetId`; delete that one. That is an image over 16 megapixels, or one whose re-encoded bytes would be over 10 MiB. The message says \"The image is over 10 MiB or 16 megapixels\" for all three.",
            "A `Board-Image-Sha256` that is missing, isn't a hex SHA-256, or doesn't match the file returns 400 `BOARD_INVALID_INPUT`. The server checks it before reserving an image, so no failed image is left behind, the error has no `conflict.assetId`, and there is nothing to delete. Fix the header and upload again with a new key.",
            "These refusals also come before the server reserves an image, so they leave no image and have no `conflict.assetId`: 409 `BOARD_ARCHIVED` or `BOARD_ISSUE_ARCHIVED`, 404 `BOARD_NOT_FOUND` or `BOARD_ISSUE_NOT_FOUND`, 403 `BOARD_FORBIDDEN`, 409 `IDEMPOTENCY_KEY_REUSED`, 429 `BOARD_IMAGE_BUSY` and 503 `BOARD_UPLOADS_DISABLED`. Any other failure without `conflict.assetId`, such as a 5xx from board storage or a timeout, may come after the reservation and leave an image the error doesn't name: send the same upload again with the same idempotency key, and the answer names the image if one was reserved (`BOARD_ASSET_PENDING` or `BOARD_ASSET_FAILED` with `conflict.assetId`, or the 201 if it finished).",
          ],
        },
        {
          id: "get-image", method: "GET", path: "/api/boards/{boardId}/issues/{issueId}/assets/{assetId}", title: "Get an image's status", scopes: ["boards:read"],
          summary: "Returns an upload's status: `pending`, `ready` or `failed`.",
          pathParams: [boardId, issueId, { name: "assetId", type: "string", required: true, description: "The image's ID." }],
          response: "200 with `{ id, state, errorCode?, contentPath? }`.",
        },
        {
          id: "get-image-content", method: "GET", path: "/api/boards/{boardId}/issues/{issueId}/assets/{assetId}/content", title: "Download an image", scopes: ["boards:read"],
          summary: "Returns the image bytes.",
          pathParams: [boardId, issueId, { name: "assetId", type: "string", required: true, description: "The image's ID." }],
          response: "200 with the image.",
        },
        {
          id: "delete-image", method: "DELETE", path: "/api/boards/{boardId}/issues/{issueId}/assets/{assetId}", title: "Delete an image", scopes: ["boards:write"],
          summary: "Deletes an image from the issue. The stored bytes are removed in the background. Markdown that still links to it will show a broken image.",
          pathParams: [boardId, issueId, { name: "assetId", type: "string", required: true, description: "The image's ID." }],
          response: "202 with `{ jobId }`.",
        },
      ],
    },
    {
      id: "pull-requests",
      title: "Pull requests",
      intro:
        "When the workspace has connected GitHub (Settings → Integrations), a pull request whose branch or title names an issue key " +
        "(for example `web-12-fix-redirect`) links to that issue automatically. Opening it moves the issue to the board's first In progress state and merging it to its first Done state, unless the issue is already in that category.",
      endpoints: [
        {
          id: "issue-pull-requests", method: "GET", path: "/api/boards/{boardId}/issues/{issueId}/pull-requests", title: "List an issue's pull requests", scopes: ["boards:read"],
          summary: "Lists the pull requests linked to an issue, with their state and checks.",
          pathParams: [boardId, issueId],
          response: "200 with `{ items: PullRequest[], someUnavailable, linksTruncated, linkedOutsideScope, linkedNotLoaded, coverage }`; `linksTruncated`, `linkedOutsideScope` and `linkedNotLoaded` described issues imported from GitHub and are always `false`, and `coverage` is `complete`. 404 `BOARD_ISSUE_NOT_FOUND` when the issue has no pull request tracking (its `pullRequests` is null).",
          notes: ["Check the issue's `pullRequests` first: when it's null, there is nothing to list. The 404 for that case is the same as for a wrong issue ID, in the API and in the CLI."],
        },
        {
          id: "hide-pull-request", method: "POST", path: "/api/boards/{boardId}/pull-requests/{pullRequestId}/hide", title: "Hide a pull request", scopes: ["boards:manage"], idempotent: true,
          summary: "Hides a linked pull request from the board's readers. The response lists the issues it was linked to. Needs an owner or admin.",
          pathParams: [boardId, { name: "pullRequestId", type: "string", required: true, description: "The linked pull request's ID, from List an issue's pull requests. The command-line tool's `boardPullRequests.hide` names it `prId`: `\"path\":{\"boardId\":\"…\",\"prId\":\"…\"}`." }],
          response: "200 with `{ repositoryId, nodeId, hiddenAt, affectedIssueIds, hiddenNow }`.",
        },
      ],
    },
    {
      id: "github",
      title: "GitHub repositories",
      intro: "A linked repository is an automatic pull request link: a pull request naming one of the board's issue keys links it. Importing GitHub issues was removed: earlier imports became pull request links, and their copies regular issues.",
      endpoints: [
        {
          id: "list-bindings", method: "GET", path: "/api/boards/{boardId}/github/bindings", title: "List linked repositories", scopes: ["boards:manage"],
          summary: "Lists the repositories linked to the board, unlinked ones included.",
          pathParams: [boardId], response: "200 with `{ items: GitHubBinding[] }`.",
        },
        {
          id: "get-binding", method: "GET", path: "/api/boards/{boardId}/github/bindings/{bindingId}", title: "Get a linked repository", scopes: ["boards:manage"],
          summary: "Returns one linked repository.",
          pathParams: [boardId, bindingId], response: "200 with a GitHubBinding.",
        },
        {
          id: "import-preview", method: "POST", path: "/api/boards/{boardId}/github/import-preview", title: "Preview a pull request link", scopes: ["boards:manage"],
          summary: "Shows what linking a repository's pull requests would show on the board, and who could read them. Importing GitHub issues was removed.",
          pathParams: [boardId],
          body: [
            { name: "accountId", type: "string", required: true, description: "The connected GitHub account's ID: the `accountId` of a repository the workspace already links (List linked repositories). Otherwise preview from the app." },
            { name: "repositoryId", type: "integer", required: true, description: "GitHub's repository ID." },
            { name: "issueState", type: "\"all\" | \"open\"", required: true, description: "Send `all`. Only an import used it." },
            { name: "mode", type: "\"pull_requests\"", description: "Send `pull_requests`. Omitted, or `import_once` or `continuous`, is 410 `BOARD_GITHUB_IMPORT_REMOVED`." },
          ],
          exampleBody: { accountId: "ACCOUNT_ID", repositoryId: 123456789, issueState: "all", mode: "pull_requests" },
          response: "200 with `{ board, account, repository, audience, families, existingBinding, exclusions, boardIssuesRemaining, previewDigest, syncAvailable }`: what would be shown and who could read it. `exclusions` counted issues an import would skip and is always `0`. `syncAvailable` is false when the server can't receive GitHub's webhooks; starting the link then fails with 409 `BOARD_GITHUB_SYNC_UNAVAILABLE`. 410 `BOARD_GITHUB_IMPORT_REMOVED` for an import mode.",
        },
      ],
    },
    {
      id: "ticket-links", title: "Workspace ticket links",
      intro: "A Board pairs with one issue database. Each Board issue can link to several tickets in that database and each ticket can point back to several issues on that Board. Linking never changes workflow state.",
      endpoints: [
        {
          id: "card-links", method: "GET", path: "/api/boards/{boardId}/linked-tickets", title: "Read links for Board cards",
          scopes: ["boards:read", "issues:read"], pathParams: [boardId], summary: "Resolve links for a batch of Board issue IDs.",
          query: [{ name: "ids", type: "string", required: true, description: "Up to 100 comma-separated issue IDs." }],
          exampleQuery: "ids=first-id,second-id", response: "200 with an array of link sets keyed by issueId.",
        },
        {
          id: "get-links", method: "GET", path: "/api/boards/{boardId}/issues/{issueId}/linked-tickets", title: "Read linked tickets",
          scopes: ["boards:read", "issues:read"], pathParams: [boardId, issueId],
          summary: "Read active, visible tickets and the link revision. Retry an incomplete result before editing.",
          response: "200 with issueId, rev, items and incomplete.",
        },
        {
          id: "save-links", method: "POST", path: "/api/boards/{boardId}/issues/{issueId}/linked-tickets", title: "Change ticket links",
          scopes: ["boards:write", "issues:read"], pathParams: [boardId, issueId], idempotent: true,
          summary: "Only tickets in the paired issue database can be linked or unlinked. A session manager selects the Board in Database settings. Read the current links first with both read grants. A stale revision returns 409.",
          body: [
            { name: "expectedRev", type: "string", required: true, description: "The rev from Read linked tickets." },
            { name: "add", type: "object[]", required: true, description: "Up to 16 databaseId and ticketId pairs to link." },
            { name: "remove", type: "object[]", required: true, description: "Up to 16 databaseId and ticketId pairs to unlink." },
          ],
          exampleBody: { expectedRev: "1", add: [{ databaseId: "database-id", ticketId: "ticket-id" }], remove: [] },
          response: "200 with issueId only. Read the links again to see the current list.",
        },
      ],
    },
  ],
  objects: [
    {
      name: "Board",
      description: "A board. Revisions are decimal strings.",
      fields: [
        { name: "id", type: "string", description: "The board's ID." },
        { name: "key", type: "string", description: "The issue key prefix, e.g. `WEB`." },
        { name: "name", type: "string", description: "The board's name." },
        { name: "readMode", type: "\"open\" | \"restricted\"", description: "`open`: every member can read. `restricted`: viewers only through `groupIds`; editors and above always can." },
        { name: "settingsRev", type: "string", description: "Pass as `expectedSettingsRev` when archiving or restoring." },
        { name: "archivedAt", type: "string | null", description: "When it was archived." },
        { name: "createdAt / updatedAt", type: "string", description: "ISO 8601 timestamps." },
        { name: "capabilities", type: "object", description: "`{ read, write, manage, uploads }`: what the caller may do." },
        { name: "rootId", type: "string", description: "The storage root that holds the board's data." },
        { name: "groupIds", type: "string[]", description: "Groups that can read a restricted board. Only on single-board responses (get, create, archive, restore), and only for owners and admins." },
      ],
    },
    {
      name: "Issue",
      description: "An issue. Its display key is the board key and its number, e.g. `WEB-12`.",
      fields: [
        { name: "id / boardId", type: "string", description: "The issue's ID, used in paths, and its board's." },
        { name: "key / number", type: "string", description: "`WEB-12` and `12`." },
        { name: "title / description", type: "string", description: "Description is Markdown." },
        { name: "state", type: "string", description: "Its state's category: `backlog`, `todo`, `in_progress`, `done` or `canceled`." },
        { name: "stateId", type: "string", description: "Its state, from Get a board's layout." },
        { name: "priority", type: "integer", description: "0 None, 1 Urgent, 2 High, 3 Medium, 4 Low." },
        { name: "assignee", type: "{ memberId, name } | null", description: "Null when unassigned, or when the assignee can no longer write (`assigneeUnavailable` is then true)." },
        { name: "dueDate", type: "string | null", description: "`YYYY-MM-DD`." },
        { name: "revisions", type: "object", description: "`title`, `description`, `state`, `priority`, `assignee`, `dueDate`, `order`, `archive`: pass these as expected revisions." },
        { name: "stateChangedAt", type: "string | null", description: "When the state last changed." },
        { name: "lastWork", type: "object | null", description: "Who last worked on it, when, and whether in the app (`session`) or through the API (`token`, with its client)." },
        { name: "openQuestion", type: "object | null", description: "The open question's comment ID, author and time." },
        { name: "pullRequests", type: "object | null", description: "Null when the board links no repository's pull requests. Otherwise counts (`total`, `open`, `draft`, `merged`, `closed`, `failingChecks`, `awaitingReview`), `someUnavailable` (some are withheld because GitHub access was lost) and `coverage`, always `complete`. `linkedOutsideScope` and `linkedNotLoaded` described issues imported from GitHub and are always `false`." },
        { name: "archivedAt / createdAt / updatedAt", type: "string", description: "ISO 8601 timestamps; `archivedAt` may be null." },
      ],
    },
    {
      name: "Comment",
      description: "A comment or question on an issue.",
      fields: [
        { name: "id / issueId", type: "string", description: "IDs." },
        { name: "body", type: "string | null", description: "Markdown; null once redacted." },
        { name: "author", type: "{ userId, name } | null", description: "Who wrote it." },
        { name: "bodyRev", type: "string", description: "Pass as `expectedBodyRev` when editing." },
        { name: "intent", type: "\"comment\" | \"question\"", description: "What kind of comment it is." },
        { name: "question", type: "{ state, reason, resolvedAt, resolvedBy } | null", description: "Null for a plain comment. For a question: `state` is `open`, `answered` or `replaced`; `reason` says how it closed, `reply` (someone other than its author replied), `marked` (Mark a question answered) or `replaced` (a newer question); `resolvedAt` is when it closed; `resolvedBy` is `{ userId, name }`, who replied, marked it or asked the newer question. All three are null while it's open. The command-line tool leaves out `resolvedBy.name`." },
        { name: "origin / clientLabel", type: "string", description: "Written in the app (`session`) or through the API (`token`, with the `Filestor-Client` it sent)." },
        { name: "createdAt / updatedAt / redactedAt", type: "string", description: "ISO 8601 timestamps; `redactedAt` may be null." },
      ],
    },
    {
      name: "Activity",
      description: "One change to an issue. Board feed items add the `issue` they belong to, and a `subject` that is always null for now.",
      fields: [
        { name: "sequence", type: "string", description: "Increases with every change." },
        { name: "action", type: "string", description: "E.g. `created`, `fields_updated`, `moved`, `archived`, `comment_created`, `pr_linked`, `pr_state_changed`, `question_answered`." },
        { name: "fields", type: "string[]", description: "Names of the fields that changed." },
        { name: "actor", type: "{ userId, name } | null", description: "Who made the change." },
        { name: "origin", type: "string", description: "`session`, `token` or `github_sync`." },
        { name: "clientLabel", type: "string | null", description: "For token work, the `Filestor-Client` it sent (`unknown` when missing or malformed)." },
        { name: "createdAt", type: "string", description: "ISO 8601 timestamp." },
      ],
    },
    {
      name: "FeedItem",
      description: "One change in a board's activity feed.",
      fields: [
        { name: "sequence / action / fields / actor / origin / createdAt", type: "—", description: "As in Activity." },
        { name: "issue", type: "{ id, key, archived }", description: "The issue it happened to." },
        { name: "client", type: "string | null", description: "For token work, a display name: `Claude Code`, `Codex`, `Filestor CLI` or `MCP` for those tools' labels, otherwise `API`." },
        { name: "subject", type: "null", description: "Reserved; always null for now." },
      ],
    },
    {
      name: "PullRequest",
      description: "A pull request linked to an issue.",
      fields: [
        { name: "id / number / title / htmlUrl", type: "—", description: "Its ID (used to hide it), GitHub number, title and URL." },
        { name: "state", type: "string", description: "`draft`, `open`, `merged` or `closed`." },
        { name: "headLabel / baseRef / headSha", type: "string", description: "Branch, target branch and the commit its checks describe." },
        { name: "author / mergedBy", type: "{ id, login } | null", description: "GitHub accounts." },
        { name: "reviews", type: "object", description: "`approvals`, `changesRequested`, `pendingRequests` and the reviewers." },
        { name: "checks", type: "object", description: "`rollup`, `total`, `failing` and the individual checks." },
        { name: "createdAt / updatedAt / mergedAt / closedAt", type: "string | null", description: "ISO 8601 timestamps." },
      ],
    },
    {
      name: "GitHubBinding",
      description: "A repository linked to a board.",
      fields: [
        { name: "id", type: "string", description: "The binding's ID." },
        { name: "repository", type: "object", description: "`{ id, fullName, private, htmlUrl }`." },
        { name: "mode", type: "string", description: "Always `pull_requests` (automatic pull request links). The imports' `import_once` and `continuous` were removed." },
        { name: "status", type: "string", description: "`queued`, `complete`, `paused`, `unlinked` or `removing` (its pull requests are being deleted)." },
        { name: "pauseReason", type: "string | null", description: "`access` while paused: the GitHub account can't read the repository anymore. The link resumes (`complete`) within 15 minutes of GitHub answering for the repository again. Otherwise `null`." },
        { name: "accountId / accountLogin", type: "string | null", description: "The connected GitHub account it reads through: pass `accountId` to Preview a pull request link." },
      ],
    },
  ],
};
