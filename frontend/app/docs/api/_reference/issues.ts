import type { ApiArea, ApiEndpoint, ApiField } from "./types";

const field = (name: string, type: string, description: string, required = false): ApiField =>
  ({ name, type, description, required });
const id = (name: string, description: string) => field(name, "string", description, true);
const db = id("db", "The database ID.");
const ticket = id("ticket", "The ticket ID.");
const cursor = field("cursor", "string", "Use the previous nextCursor with the same filters.");
const archived = field("archived", "boolean", "Include archived records alongside active ones.");
const catalog = "/api/issue-databases";
const database = catalog + "/{db}";
const collection = database + "/tickets";
const item = collection + "/{ticket}";
const read = ["issues:read"];
const write = ["issues:write"];
const manage = ["issues:manage"];
const ticketFields = [
  id("title", "One line of up to 240 characters."),
  field("type", "string", "One of epic, story, task, bug or investigation. Defaults to task."),
  field("description", "string", "The ticket body. Visible to ticket readers."),
  field("stateId", "string", "A workflow state ID. Defaults to the first Todo state."),
  field("priority", "integer", "0 for none, or 1 through 4."),
  field("assigneeMemberId", "string | null", "The member ID of an eligible editor or manager."),
  field("dueDate", "string | null", "A calendar date in YYYY-MM-DD format."),
  field("labels", "string[]", "The ticket labels."),
];
const states = ["backlog", "todo", "in_progress", "done", "canceled"].map((category) =>
  ({ id: category, category, name: category === "in_progress" ? "In progress" : category[0].toUpperCase() + category.slice(1) }));

function transition(target: "database" | "ticket", action: "archive" | "restore"): ApiEndpoint {
  const isDatabase = target === "database";
  const revision = isDatabase ? "expectedSettingsRev" : "expectedArchiveRev";
  return {
    id: action + "-" + target, method: "POST", path: (isDatabase ? database : item) + "/" + action,
    title: (action === "archive" ? "Archive" : "Restore") + " a " + target,
    summary: isDatabase ? "Change whether the database accepts work. Ticket states and archive flags stay intact."
      : "Change this ticket's archive flag. Its state and descendants stay intact.",
    scopes: isDatabase ? manage : write, idempotent: true, pathParams: isDatabase ? [db] : [db, ticket],
    body: [id(revision, isDatabase ? "The database's current settingsRev." : "The ticket's current revisions.archive.")],
    exampleBody: { [revision]: "1" }, response: isDatabase ? "200 with the IssueDatabase." : "200 with the Ticket.",
  };
}

export const issuesArea: ApiArea = {
  slug: "issues", title: "Issues", prefixes: [catalog],
  blurb: "Track tickets and sub-issues, discuss them and find related Board work.",
  intro: "A ticket can exist without Board work. Use an immutable ID to edit a ticket. Its display key can be reused after storage recovery. " +
    "Grants are independent and the member's live permissions still apply. The HTTP endpoints here are outside the current CLI and SDK operation set.",
  groups: [
    {
      id: "databases", title: "Issue databases",
      intro: "Managers can create, archive and restore databases. Use the app for settings, access changes and deletion.",
      endpoints: [
        {
          id: "directory", method: "GET", path: catalog, scopes: read, title: "List databases",
          summary: "Find readable databases by name.", query: [archived], exampleQuery: "archived=true",
          response: "200 with items and canCreate. Capabilities describe member access. The token still needs the relevant grant.",
        },
        {
          id: "create-database", method: "POST", path: catalog, scopes: manage, title: "Create a database", idempotent: true,
          summary: "Reserve a workspace prefix and initialize a database on a managed R2 root.",
          body: [id("name", "Database name."), id("key", "Two to ten uppercase letters or digits starting with a letter."),
            id("rootId", "The R2 root ID."), id("readMode", "open or restricted."),
            field("groupIds", "string[]", "Viewer group IDs. Use an empty array for open access.", true)],
          exampleBody: { name: "Product", key: "WEB", rootId: "root-id", readMode: "restricted", groupIds: [] },
          response: "201 with the new IssueDatabase.",
        },
        {
          id: "get-database", method: "GET", path: database, scopes: read, title: "Get a database", pathParams: [db],
          summary: "Read database settings and member capabilities.", response: "200 with the IssueDatabase.",
        },
        transition("database", "archive"), transition("database", "restore"),
        {
          id: "layout", method: "GET", path: database + "/layout", scopes: read, pathParams: [db], title: "Get the workflow",
          summary: "Read ordered states, defaults, counts and eligible assignees.", response: "200 with the layout and its rev.",
        },
        {
          id: "states", method: "PUT", path: database + "/states", scopes: manage, pathParams: [db], title: "Replace workflow states",
          summary: "Keep at least one state in every category. Migrations include archived tickets.", idempotent: true,
          body: [id("expectedRev", "The current layout rev."), field("states", "object[]", "Ordered name and category pairs. Retain IDs for existing states.", true),
            field("removals", "object[]", "Each removed id and its retained moveTo destination.", true),
            field("defaultStateIds", "string[]", "State IDs selected in the initial view.")],
          exampleBody: { expectedRev: "1", states, removals: [], defaultStateIds: ["todo"] },
          response: "200 with the resulting layout.",
        },
      ],
    },
    {
      id: "tickets", title: "Tickets and sub-issues", endpoints: [
        {
          id: "list-tickets", method: "GET", path: collection, title: "List tickets", scopes: read, pathParams: [db],
          summary: "Results default to numeric key order. In tree mode a matching descendant includes its ancestors for context.",
          query: [field("mode", "string", "tree (default), flat, roots or children."), cursor,
            field("sort", "string", "key (default) or updated. Recently updated sorts newest first among siblings or across all flat matches. Ties use numeric keys. Restart from the first page if a change invalidates the cursor."),
            field("boardCounts", "boolean", "Include boardIssueCount for each ticket. Requires boards:read as well. A null count means the read was incomplete. Retry the page."),
            field("limit", "integer", "1 to 50 matches per page."), field("parentId", "string", "Limit to a subtree. Required for children."),
            field("assignee", "string", "me, unassigned or a member ID."), field("stateIds", "string", "Comma-separated state IDs."),
            field("search", "string", "Match key or title."), archived, field("closed", "boolean", "Limit to done and canceled.")],
          exampleQuery: "mode=tree&limit=25", response: "200 with items, matches excluding context and nextCursor.",
        },
        {
          id: "get-ticket", method: "GET", path: item, scopes: read, pathParams: [db, ticket], title: "Get a ticket",
          summary: "Read a ticket, its ancestors and direct child progress.", response: "200 with the Ticket.",
        },
        {
          id: "resolve", method: "GET", path: collection + "/by-key/{key}", scopes: read, title: "Resolve a key",
          pathParams: [db, id("key", "A full key such as WEB-100.2.")],
          summary: "Look up the current holder of a display key.", response: "200 with the Ticket.",
        },
        {
          id: "create-ticket", method: "POST", path: collection, scopes: write, title: "Create a ticket",
          summary: "Supply a parent to create a sub-issue. Parentage is fixed on creation.", pathParams: [db], idempotent: true,
          body: [...ticketFields, field("parentId", "string | null", "The active parent ticket ID in this database.")],
          exampleBody: { title: "Profile folder loading", type: "investigation", parentId: "parent-id" }, response: "201 with the Ticket.",
        },
        {
          id: "edit-ticket", method: "PATCH", path: item, scopes: write, title: "Edit a ticket", pathParams: [db, ticket], idempotent: true,
          summary: "Update selected fields together. A stale field returns 409 without applying the edit.",
          body: [field("fields", "object", "Changed ticket fields. Omit parentId.", true),
            field("expected", "object", "Each supplied field's current revision string.", true)],
          exampleBody: { fields: { priority: 2 }, expected: { priority: "1" } }, response: "200 with the Ticket.",
        },
        transition("ticket", "archive"), transition("ticket", "restore"),
        {
          id: "backlinks", method: "GET", path: item + "/board-issues", scopes: ["boards:read", "issues:read"],
          title: "Find linked Board issues", pathParams: [db, ticket], query: [cursor],
          summary: "Page through linked work on the paired Board. Follow nextCursor for more results. Retry incomplete reads before concluding there are no links.",
          response: "200 with items, nextCursor and incomplete.",
        },
      ],
    },
    {
      id: "discussion", title: "Activity and suggested tasks", endpoints: [
        {
          id: "activity", method: "GET", path: item + "/activity", scopes: read, title: "Read activity", pathParams: [db, ticket],
          summary: "Find comments, changes and proposals with author attribution.", query: [cursor], response: "200 with items and nextCursor.",
        },
        {
          id: "comment", method: "POST", path: item + "/comments", scopes: write, title: "Add a comment", pathParams: [db, ticket],
          summary: "Discuss a ticket. Removal is available only in the app.", idempotent: true,
          body: [id("body", "The comment text.")], exampleBody: { body: "Reproduced with a large folder." }, response: "201 with the comment ID.",
        },
        {
          id: "edit-comment", method: "PATCH", path: item + "/comments/{comment}", scopes: write, title: "Edit a comment",
          pathParams: [db, ticket, id("comment", "The comment ID.")], idempotent: true, summary: "Edit your own comment at the reviewed revision.",
          body: [id("body", "Replacement text."), id("expectedBodyRev", "The comment's current bodyRev.")],
          exampleBody: { body: "Reproduced with 2,000 files.", expectedBodyRev: "1" }, response: "200 with the comment ID.",
        },
        {
          id: "propose", method: "POST", path: item + "/suggestions", scopes: write, title: "Propose tasks",
          summary: "Record an optional breakdown without creating tickets.", pathParams: [db, ticket], idempotent: true,
          body: [field("titles", "string[]", "One to 50 suggested titles.", true)], exampleBody: { titles: ["Measure load time", "Check thumbnails"] },
          response: "200 with proposalId. Read activity for suggestion IDs and the proposal revision.",
        },
        {
          id: "accept", method: "POST", path: item + "/suggestions/{proposal}/accept", scopes: write, title: "Accept suggestions",
          summary: "Create selected sub-issues together in proposal order. Each suggestion can be accepted once.", idempotent: true,
          pathParams: [db, ticket, id("proposal", "The proposal ID.")],
          body: [id("expectedRev", "The proposal's current rev."), field("suggestionIds", "string[]", "IDs of pending suggestions.", true)],
          exampleBody: { expectedRev: "1", suggestionIds: ["suggestion-id"] }, response: "200 with children mapping suggestion IDs to ticket IDs.",
        },
      ],
    },
  ],
  objects: [
    { name: "IssueDatabase", description: "A workspace ticket database.", fields: [
      id("id", "The database ID."), id("key", "Reserved ticket prefix."), id("name", "Display name."), id("rootId", "Storage root ID."),
      id("settingsRev", "Revision for archive and restore."), id("readMode", "Viewer access policy."),
      field("groupIds", "string[]", "Viewer grants in manager detail."), field("capabilities", "object", "Live member permissions."),
      field("archivedAt", "string | null", "Archive timestamp.") ] },
    { name: "Ticket", description: "A workspace ticket.", fields: [
      id("id", "Stable ticket ID."), id("databaseId", "Owning database ID."), id("key", "Current display key."),
      field("parentId", "string | null", "Immutable parent ID."), ...ticketFields,
      id("state", "Workflow category."), id("stateName", "Display state."), field("revisions", "object", "Decimal revision strings by field."),
      field("ancestors", "object[]", "Root to immediate parent."), field("progress", "object", "Direct active child counts for total, done and canceled."),
      field("lastWork", "object", "Member, time, origin and client attribution."), field("archivedAt", "string | null", "Archive timestamp.") ] },
  ],
};
