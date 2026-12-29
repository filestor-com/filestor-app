import type { ApiArea, ApiField } from "./types";

const path: ApiField = { name: "path", type: "string", required: true, description: "The entry's full path, e.g. `r2://acme-files/projects/report.pdf`." };
const folderPath: ApiField = { name: "path", type: "string", required: true, description: "The folder's full path. A root's own `path` lists its top level." };
const sort: ApiField = { name: "sort", type: "\"name\" | \"size\" | \"modified\" | \"type\"", description: "Sort field (default `name`). `type` sorts by extension. Folders always come first." };
const order: ApiField = { name: "order", type: "\"asc\" | \"desc\"", description: "Default `asc`." };

const exclusiveDestination: ApiField = {
  name: "exclusive",
  type: "boolean",
  description: "Set to `true` on R2 or S3 to refuse an occupied destination. Omitting it or sending `false` allows replacement.",
};
const exclusiveNotes = [
  "On R2, a different Unicode spelling of the same source key returns 409 even in replacement mode. Reopen the original path and choose a visibly different destination. If an older server removed the source, restore it from an independent backup.",
  "Use the source entry path without a trailing slash. Exclusive requests reject a trailing slash with 400 because it may refer to a folder marker.",
  "Verify server support before using `exclusive`. Older servers can ignore the field and replace data. The current SDK snapshot does not include this option for Rename or Move.",
  "With `exclusive: true`, an existing file or folder at the destination returns 409. Choose a different destination. The server never adds a suffix or retries without the condition. Filestor returns 400 if the provider rejects conditional copies.",
  "Protection applies per destination key when the provider honors the condition. It does not lock the source or folder prefix. A late conflict leaves the source intact but may leave some children at the destination. Inspect both folders before retrying.",
  "For bucket folders, 412 means the source changed or could not be verified. A 502 can mean source cleanup was incomplete. Some children may already have moved. Pause edits and compare both folders before retrying.",
];

export const filesArea: ApiArea = {
  slug: "files",
  title: "Files and search",
  blurb: "Browse, read, upload and change files, restore versions, search, and read the notes graph.",
  intro:
    "Every file and folder has a full path that starts with its storage root's `path`: `r2://bucket[/prefix]` or `s3://bucket[/prefix]` for a bucket, " +
    "`agent://<agentId>/<folder>` for a folder shared by an agent. Get the roots and their paths from `GET /api/roots` (see Storage roots), then append " +
    "`/`-separated names, e.g. `r2://acme-files/projects/report.pdf`. A path inside no root, such as `/`, is refused: a folder listing answers 403 with no `code`. The token's scope is checked first, so without `files:read` the answer is 403 `INSUFFICIENT_SCOPE` instead. Reading needs `files:read` and writing `files:write`; " +
    "the user's role still applies, so writes need an editor, admin or owner.",
  prefixes: ["/api/files", "/api/search", "/api/notes"],
  groups: [
    {
      id: "read",
      title: "Browse and read",
      intro:
        "Open roots can be read by every workspace member. On a restricted root a viewer sees only the folders their groups were granted, " +
        "and listings leave out everything else. A path that isn't inside one of the workspace's roots, or that the user can't read, returns 403. " +
        "On R2, a folder lookup or listing can return 409 `R2_FOLDER_SPELLING_MISMATCH` if the provider returns a different parent spelling or an ambiguous child. " +
        "Stop and check the exact names in the parent folder before continuing. " +
        "Agent roots answer 503 while their agent is offline or busy.",
      endpoints: [
        {
          id: "list-folder", method: "GET", path: "/api/files", title: "List a folder", scopes: ["files:read"],
          summary: "Returns every entry in a folder (not its subfolders' contents) in one response. For large folders, use List a folder page by page.",
          query: [folderPath, sort, order],
          exampleQuery: "path=r2://acme-files/projects&sort=modified&order=desc",
          response: "200 with `FileEntry[]`.",
        },
        {
          id: "list-folder-page", method: "GET", path: "/api/files/page", title: "List a folder page by page", scopes: ["files:read"],
          summary: "Returns a folder's entries one page at a time.",
          query: [
            folderPath, sort, order,
            { name: "cursor", type: "string", description: "The `nextCursor` from the previous page." },
            { name: "limit", type: "integer", description: "Page size, 1–500 (default 200)." },
          ],
          exampleQuery: "path=r2://acme-files/projects&limit=100",
          response: "200 with `{ entries: FileEntry[], nextCursor }`. `nextCursor` is null on the last page.",
          notes: [
            "With the default `sort=name&order=asc`, a bucket root pages through the bucket's own key order: folders and files mixed, by byte order rather than case-insensitive name.",
            "A page can hold fewer than `limit` entries even when more follow. Keep going until `nextCursor` is null.",
          ],
        },
        {
          id: "get-info", method: "GET", path: "/api/files/info", title: "Get a file's details", scopes: ["files:read"],
          summary: "Returns one file or folder's details.",
          query: [path], exampleQuery: "path=r2://acme-files/projects/report.pdf",
          response: "200 with a FileEntry. 404 when nothing is at the path.",
        },
        {
          id: "download", method: "GET", path: "/api/files/content", title: "Download a file", scopes: ["files:read"],
          summary: "Returns a file's bytes as an attachment, or redirects to a short-lived download link for them.",
          query: [path, { name: "inline", type: "\"1\"", description: "`1` streams the bytes through the API with `Content-Disposition: inline` instead of redirecting." }],
          exampleQuery: "path=r2://acme-files/projects/report.pdf",
          response: "302 to a signed download URL (valid for 5 minutes, no token needed), or 200 with the bytes.",
          notes: [
            "Bucket roots, and agents with a download tunnel, usually redirect: follow it (`curl -L`).",
            "With `inline=1`, HTML, SVG, XML and JavaScript are served as `text/plain`.",
          ],
        },
        {
          id: "preview", method: "GET", path: "/api/files/preview", title: "Preview a file", scopes: ["files:read"],
          summary: "Says how a file can be previewed and, for text, returns its first 10 KB.",
          query: [path], exampleQuery: "path=r2://acme-files/projects/notes.md",
          response: "200 with `{ type, content }`: `text` with the start of the file, `image` (fetch it with Download a file), or `metadata` with `content: null` for anything else, including folders.",
        },
        {
          id: "preview-pdf", method: "GET", path: "/api/files/preview-pdf", title: "Convert a document to PDF", scopes: ["files:read"],
          summary: "Converts an office document to PDF for viewing: Word, Excel and PowerPoint files (`.docx`, `.xlsx`, `.pptx`, `.doc`, `.xls`, `.ppt`), RTF and OpenDocument files, up to 100 MB.",
          query: [path], exampleQuery: "path=r2://acme-files/projects/budget.xlsx",
          response: "200 with the PDF (`application/pdf`).",
          notes: [
            "Another file type, a larger file or a document that fails to convert returns 415. When too many conversions are running the server returns 503 with `Retry-After`.",
            "Conversions are cached until the file changes, so a repeat request is fast.",
          ],
        },
      ],
    },
    {
      id: "write",
      title: "Create and change",
      intro:
        "Writes need an editor, admin or owner; group grants never let a viewer write. Names can't be empty, `.` or `..`, or contain `/`, `\\` or " +
        "control characters, and are at most 255 bytes. Each root's top-level `.filestor` folder belongs to Filestor and can't be read or changed. " +
        "Create and Rename refuse whitespace-only names, malformed Unicode and percent-encoded dots, separators or control bytes with 400. " +
        "On R2 and S3, each resulting object key can use up to 1,024 UTF-8 bytes including the configured prefix, separators and folder markers. " +
        "Search updates names and paths in the background. List the folder to check a recent change.",
      endpoints: [
        {
          id: "create", method: "POST", path: "/api/files/create", title: "Create a file or folder", scopes: ["files:write"],
          summary: "Creates an empty file or a folder.",
          body: [
            { name: "parentPath", type: "string", required: true, description: "The folder to create it in." },
            { name: "name", type: "string", required: true, description: "The new entry's name." },
            { name: "type", type: "\"file\" | \"directory\"", required: true, description: "What to create." },
            { name: "exclusive", type: "boolean", description: "Files always use exclusive creation. On R2 and S3, set this to `true` for a directory to refuse an existing file, folder marker or child prefix." },
          ],
          exampleBody: { parentPath: "r2://acme-files/projects", name: "drafts", type: "directory", exclusive: true },
          response: "201 with the new FileEntry. 409 on an exclusive create conflict.",
          notes: [
            "On R2 and S3, a folder blocks file creation and a file blocks folder creation. A prefix check cannot prevent concurrent writes to other keys.",
            "Without `exclusive: true`, R2 reuses an existing folder with the exact spelling without rewriting its marker. A different spelling can return 409 `R2_FOLDER_SPELLING_MISMATCH`. Retry from the original folder or choose a visibly different name.",
            "Omitting `exclusive` or sending `false` for an S3 directory can rewrite its marker. Older servers can also rewrite the marker even with `true`. Verify server support before relying on this protection.",
            "The conditional write protects the exact marker key when the provider honors the condition. It cannot lock the entire prefix against concurrent writes. Agent roots already refuse existing files and directories.",
          ],
        },
        {
          id: "rename", method: "PUT", path: "/api/files/rename", title: "Rename", scopes: ["files:write"],
          summary: "Renames a file or folder in place. A folder is renamed with everything in it.",
          body: [
            path,
            { name: "newName", type: "string", required: true, description: "The new name (not a path)." },
            exclusiveDestination,
          ],
          exampleBody: { path: "r2://acme-files/projects/plan.md", newName: "plan-2027.md", exclusive: true },
          response: "200 with the renamed FileEntry.",
          notes: [
            "By default, an existing file with the new name is replaced. Renaming to the current name changes nothing and returns the entry as it is.",
            ...exclusiveNotes,
            "On an agent root, changing the name with `exclusive: true` returns 400. The agent cannot guarantee a rename without replacement.",
            "A successful name change revokes share links and published pages on the old path or under the renamed folder.",
          ],
        },
        {
          id: "move", method: "PUT", path: "/api/files/move", title: "Move", scopes: ["files:write"],
          summary: "Moves a file or folder into another folder of the same bucket root.",
          body: [
            { name: "sourcePath", type: "string", required: true, description: "What to move." },
            { name: "targetDir", type: "string", required: true, description: "The folder to move it into." },
            exclusiveDestination,
          ],
          exampleBody: { sourcePath: "r2://acme-files/projects/plan.md", targetDir: "r2://acme-files/archive", exclusive: true },
          response: "200 with the FileEntry at its new path.",
          notes: [
            "By default, an existing file of the same name in the target folder is replaced. Moving to the current parent folder in a bucket leaves the entry unchanged.",
            ...exclusiveNotes,
            "Moving between roots, or on an agent root, returns 400.",
            "Moving a folder into itself or one of its subfolders returns 400.",
            "A successful move to another folder revokes share links and published pages on the old path or under the moved folder.",
          ],
        },
        {
          id: "copy", method: "PUT", path: "/api/files/copy", title: "Copy", scopes: ["files:write"],
          summary: "Copies a file or folder into a folder of the same bucket root. If the name is taken, the copy is named `report (1).pdf`, `report (2).pdf` and so on.",
          body: [
            { name: "sourcePath", type: "string", required: true, description: "What to copy." },
            { name: "targetDir", type: "string", required: true, description: "The folder to copy it into." },
          ],
          exampleBody: { sourcePath: "r2://acme-files/templates/report.docx", targetDir: "r2://acme-files/projects" },
          response: "200 with the copy's FileEntry.",
          notes: [
            "Copying between roots, or on an agent root, returns 400.",
            "Copying a folder into itself or one of its subfolders returns 400.",
            "After choosing a folder name, Copy checks each destination key. A late collision returns 409. Filestor returns 400 if the provider rejects conditional copies. A 412 means the source folder could not be verified.",
            "The source stays in place. A failed copy can leave a partial folder. Compare both folders before retrying to avoid creating another copy.",
          ],
        },
        {
          id: "delete", method: "DELETE", path: "/api/files/delete", title: "Delete", scopes: ["files:write"],
          summary: "Deletes a file, or a folder and everything in it. A root's top folder can't be deleted.",
          body: [path],
          exampleBody: { path: "r2://acme-files/archive/old-plan.md" },
          response: "200 with `{ ok: true }`. 404 when nothing is at the path.",
          notes: [
            "A 502 can mean a bucket folder was only partly deleted. List the folder again and check the remaining items before retrying.",
            "Share links and published pages on the path, or under a deleted folder, are revoked, even if a file later takes that path.",
            "On a bucket with versioning, a deleted file can be brought back with Undelete a file. Its links stay revoked.",
          ],
        },
        {
          id: "bulk-delete", method: "POST", path: "/api/files/bulk-delete", title: "Delete several", scopes: ["files:write"],
          summary: "Deletes up to 500 files or folders, one after another. Each path succeeds or fails on its own.",
          body: [{ name: "paths", type: "string[]", required: true, description: "Up to 500 paths." }],
          exampleBody: { paths: ["r2://acme-files/tmp/a.log", "r2://acme-files/tmp/b.log"] },
          response: "200 with `{ results: { path, ok, error? }[] }`, one per path in order.",
          notes: [
            "A folder with `ok: false` may already have lost some children. Check the error and list the folder again before retrying only the items you still want to delete.",
            "Each deleted path's share links and published pages are revoked, as for Delete.",
          ],
        },
        {
          id: "upload", method: "POST", path: "/api/files/upload", title: "Upload a file", scopes: ["files:write"], bodyType: "multipart",
          summary: "Uploads a file into a folder using its original name. The API returns 413 for a file over the server limit. A transport limit can reject the request earlier.",
          body: [
            { name: "targetDir", type: "string", required: true, description: "The folder to upload into." },
            { name: "file", type: "file", required: true, description: "The file." },
            { name: "exclusive", type: "boolean", description: "`true` refuses with 409 when a file of that name exists. On R2 and S3 this also checks for a folder at that path. By default an existing file is replaced." },
          ],
          exampleFile: "report.pdf", exampleForm: { targetDir: "r2://acme-files/projects", exclusive: "true" },
          response: "201 with the new FileEntry.",
          notes: [
            "The default file limit is 25 MiB. Agent uploads also have a 32 MiB ceiling. The smaller limit applies. An oversized multipart request can fail at the transport before the API returns a JSON error.",
            "A bucket that explicitly refuses the write for insufficient space or quota can return 507 through the server. Other storage errors can be less specific. Older servers may report a general failure.",
            "After a lost response, check the saved bytes before retrying. Use `exclusive=true` to avoid replacing an existing file.",
          ],
        },
        {
          id: "save-text", method: "PUT", path: "/api/files/text", title: "Save a text file", scopes: ["files:write"],
          summary: "Replaces an existing text file's content.",
          body: [path, { name: "content", type: "string", required: true, description: "The whole new content, saved as UTF-8. Up to the upload limit." }],
          exampleBody: { path: "r2://acme-files/projects/plan.md", content: "# Plan\n\n- Ship the beta\n" },
          response: "200 with the updated FileEntry.",
          notes: [
            "Only text files can be saved this way: a `text/*`, JSON, JavaScript, XML or YAML type, or a name ending in `.txt`, `.md`, `.markdown`, `.json`, `.js`, `.ts`, `.html`, `.css`, `.csv`, `.xml`, `.yaml` or `.yml`. Others return 415.",
            "The file must exist (404 otherwise). To make a new one, create it first.",
          ],
        },
      ],
    },
    {
      id: "versions",
      title: "Version history",
      intro:
        "The examples use acme-files with S3 versioning enabled. Version history works on S3 roots whose bucket keeps past versions (bucket versioning). Cloudflare R2 doesn't support bucket versioning, and agent roots have no version history.",
      endpoints: [
        {
          id: "list-versions", method: "GET", path: "/api/files/versions", title: "List a file's versions", scopes: ["files:read"],
          summary: "Lists a file's versions and delete markers, newest first.",
          query: [path], exampleQuery: "path=s3://acme-files/projects/plan.md",
          response: "200 with `{ supported: true, versions: FileVersion[] }`, or `{ supported: false, versions: [] }` on an agent or R2 root. Support for the lookup does not imply that S3 retained earlier versions.",
        },
        {
          id: "restore-version", method: "POST", path: "/api/files/restore", title: "Restore a version", scopes: ["files:write"],
          summary: "Copies a retained version to the current path. With S3 versioning enabled this creates a new version. With versioning suspended it can replace data written during suspension. Existing share links stay active.",
          body: [path, { name: "versionId", type: "string", required: true, description: "A `versionId` from List a file's versions." }],
          exampleBody: { path: "s3://acme-files/projects/plan.md", versionId: "VERSION_ID" },
          response: "200 with `{ ok: true }`. 400 on an agent root or when the restore fails.",
        },
        {
          id: "undelete", method: "POST", path: "/api/files/undelete", title: "Undelete a file", scopes: ["files:write"],
          summary: "Removes the current delete marker. Check which version remains. With versioning suspended an older revision may reappear. A never-versioned bucket has no deleted versions to recover.",
          body: [path],
          exampleBody: { path: "s3://acme-files/archive/old-plan.md" },
          response: "200 with `{ ok: true }`. 400 on an agent root, or when the file isn't deleted.",
        },
      ],
    },
    {
      id: "search-operations",
      title: "Search",
      intro:
        "Search matches indexed names and supported text (up to the first 100 KiB on R2 and S3). Names and paths update in the background. " +
        "Reindex to refresh text after writing, moving or renaming a file. Results include only files the user can read.",
      endpoints: [
        {
          id: "search", method: "GET", path: "/api/search", title: "Search files", scopes: ["files:read"],
          summary: "Returns up to 50 files matching the query, best match first.",
          query: [
            { name: "q", type: "string", required: true, description: "The words to search for. An empty query returns no results." },
            { name: "rootId", type: "string", description: "Only this root's files." },
            { name: "path", type: "string", description: "Only files inside this folder (its full path)." },
          ],
          exampleQuery: "q=quarterly%20budget&rootId=ROOT_ID",
          response: "200 with `SearchResult[]`. 503 `SEARCH_UNAVAILABLE` when search can't run.",
        },
        {
          id: "search-status", method: "GET", path: "/api/search/status", title: "Get index status", scopes: ["files:read"],
          summary: "Shows each readable root's index: how many files it holds, when it was last built and whether a rebuild is running.",
          response: "200 with `IndexStatus[]`.",
        },
        {
          id: "reindex", method: "POST", path: "/api/search/reindex", title: "Rebuild a root's index", scopes: ["search:reindex"],
          summary: "Starts rebuilding a root's search index in the background, reading the text of its files again. Needs a workspace admin or owner.",
          body: [{ name: "rootId", type: "string", required: true, description: "The root to index." }],
          exampleBody: { rootId: "ROOT_ID" },
          response: "202 with `{ ok: true, accepted: true, alreadyRunning }`. `alreadyRunning` is true when a rebuild of that root was already under way. Watch Get index status for `indexing` to turn false.",
          notes: ["The old index keeps answering searches until the rebuild finishes; if the rebuild fails, it stays."],
        },
      ],
    },
    {
      id: "notes",
      title: "Notes",
      intro: "A root's Markdown files (`.md`, `.markdown`) form its notes, linked by `[[wikilinks]]` and tagged with `#tags`.",
      endpoints: [
        {
          id: "notes-graph", method: "GET", path: "/api/notes/graph", title: "Get the notes graph", scopes: ["files:read"],
          summary: "Returns every note in a root with its title, links and tags, and the root's folders. The graph is cached for up to a minute.",
          query: [
            { name: "rootId", type: "string", required: true, description: "The root's ID." },
            { name: "forceRefresh", type: "\"1\"", description: "`1` rebuilds the graph instead of using the cache (at most once every 5 seconds). Ignored for viewers who can read only part of a restricted root." },
          ],
          exampleQuery: "rootId=ROOT_ID",
          response: "200 with a NotesGraph. 404 when the root doesn't exist.",
          notes: ["On a restricted root, viewers get only the notes and folders their groups were granted, or an empty graph."],
        },
      ],
    },
  ],
  objects: [
    {
      name: "FileEntry",
      description: "A file or folder.",
      fields: [
        { name: "name", type: "string", description: "The entry's name. For a root's top level, the root's name." },
        { name: "path", type: "string", description: "Its full path; pass this to other calls." },
        { name: "type", type: "\"file\" | \"directory\" | \"symlink\"", description: "What it is." },
        { name: "size", type: "integer", description: "Bytes; `0` for folders." },
        { name: "modifiedAt", type: "integer", description: "Last change, in Unix milliseconds. `0` for folders on bucket roots." },
        { name: "mimeType", type: "string | null", description: "The content type, from the file name when storage doesn't record one. Null for folders." },
        { name: "permissions", type: "string", description: "Always `rw-------`. It doesn't reflect what the caller may do." },
      ],
    },
    {
      name: "FileVersion",
      description: "One version of a file, or a delete marker.",
      fields: [
        { name: "versionId", type: "string", description: "Pass to Restore a version." },
        { name: "lastModified", type: "integer", description: "When it was written, in Unix milliseconds." },
        { name: "size", type: "integer", description: "Bytes; `0` for a delete marker." },
        { name: "isCurrent", type: "boolean", description: "Whether this is the current version. A current delete marker means the file is deleted." },
        { name: "isDeleteMarker", type: "boolean", description: "Whether this records a delete." },
        { name: "etag", type: "string | null", description: "The storage ETag; null for a delete marker." },
      ],
    },
    {
      name: "SearchResult",
      description: "One matching file.",
      fields: [
        { name: "filePath / fileName", type: "string", description: "The file's full path and name." },
        { name: "snippet", type: "string", description: "A short excerpt with matches wrapped in `<b>…</b>`; the file name when no text is indexed." },
        { name: "score", type: "number", description: "Relevance; lower (more negative) is a better match." },
        { name: "size", type: "integer", description: "Bytes, as of indexing." },
        { name: "modifiedAt", type: "integer", description: "Unix milliseconds, as of indexing." },
        { name: "mimeType", type: "string | null", description: "The content type." },
        { name: "rootId", type: "string", description: "The root the file is in." },
      ],
    },
    {
      name: "IndexStatus",
      description: "A root's search index.",
      fields: [
        { name: "rootId / rootName", type: "string", description: "The root." },
        { name: "orgId", type: "string", description: "The workspace's ID." },
        { name: "fileCount", type: "integer | null", description: "Files in the index. Null for a viewer who can read only part of a restricted root." },
        { name: "lastIndexedAt", type: "integer | null", description: "When the last rebuild finished, in Unix milliseconds; null if never." },
        { name: "indexing", type: "boolean", description: "Whether a rebuild is running." },
      ],
    },
    {
      name: "NotesGraph",
      description: "A root's notes and folders.",
      fields: [
        { name: "rootId", type: "string", description: "The root." },
        { name: "generatedAt", type: "integer", description: "When the graph was built, in Unix milliseconds." },
        { name: "truncated", type: "boolean", description: "True when the root reached the cap of 5,000 notes or 5,000 folders and the rest were left out." },
        { name: "notes", type: "Note[]", description: "Each Markdown file: `path`, `name`, `relPath` (inside the root), `title`, `links`, `tags`, `modifiedAt`, `size`." },
        { name: "folders", type: "string[]", description: "Every folder's path inside the root, including empty ones." },
      ],
    },
    {
      name: "Note",
      description: "One Markdown file in a NotesGraph. Only the first 256 KB of a note is read.",
      fields: [
        { name: "path / relPath", type: "string", description: "Its full path, and its path inside the root." },
        { name: "name", type: "string", description: "The file name." },
        { name: "title", type: "string", description: "The front matter `title`, else the first heading, else the file name without its extension." },
        { name: "links", type: "{ target, heading, alias }[]", description: "Its `[[wikilinks]]`, unresolved: `target` is the text as written; `heading` and `alias` may be null." },
        { name: "tags", type: "string[]", description: "Front matter tags and `#tags` in the text, without `#`." },
        { name: "modifiedAt / size", type: "integer", description: "Unix milliseconds, and bytes." },
      ],
    },
  ],
};
