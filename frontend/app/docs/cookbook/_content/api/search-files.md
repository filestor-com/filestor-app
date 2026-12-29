---
order: 33
path: /docs/cookbook/api/search-files
navTitle: Search Files
title: Search files
description: Search file names and text across a workspace's roots, check how current each root's index is, and rebuild it.
---

Find files by name or by the words in them, from a script, and keep the search index current. Searching in the app is described in [Preview, search and versions](/docs/search).

## Decide first

**What a search finds.** Search matches indexed names and supported text, including Markdown, JSON and CSV. On R2 and S3 it reads up to the first 100 KiB of supported files. A binary file such as `report.bin` can match by name only. Results include up to 50 matches you can read, best match first.

**How current the results are.** Names and paths update in the background. Search can briefly miss a new name or show an old path after a rename, move or deletion. Run a fresh query and [list the folder](/docs/cookbook/api/browse-and-download) to verify the current files. Fresh queries check current read access without waiting for a rebuild.

The old text can disappear before new text becomes searchable. To index new or changed text and restore text matches after a rename or move, rebuild the root's index. The previous index keeps serving searches during a rebuild. Refreshing a folder does not rebuild the index.

**Who can rebuild.** Searching and checking the index need `files:read` and any role. Rebuilding needs `search:reindex` and a workspace owner or admin.

## Before you start

- A token with `files:read`, and `roots:read` to find a root's ID. To rebuild an index, a token with `search:reindex` from an owner or admin. See [Token use cases](/docs/cookbook/api/token-use-cases).
- To search one root, find its `id` with [List roots](/docs/api/storage#list-roots).

  ```sh
  curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/roots" | jq -r '.[] | [.id, .name] | @tsv'
  export ROOT_ID='<root id>'
  ```

- `curl` and `jq`.

## Steps

1. **Search.** Send the words as `q`. Add `rootId` to search one root, and `path` (a folder's full path) to search inside one folder.

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'q=quarterly budget' --data-urlencode "rootId=$ROOT_ID" \
     "$FILESTOR_BASE_URL/api/search"
   ```

   A successful answer is `HTTP 200` with the matches ([SearchResult](/docs/api/files#object-searchresult)). `snippet` wraps matches in `<b>…</b>`, and a lower (more negative) `score` is a better match.

   ```json
   [
     {
       "filePath": "r2://acme-files/finance/budget-2027.md",
       "fileName": "budget-2027.md",
       "snippet": "Draft of the <b>quarterly</b> <b>budget</b> for …",
       "score": -7.42,
       "size": 5120,
       "modifiedAt": 1764051242000,
       "mimeType": "text/markdown",
       "rootId": "…"
     }
   ]
   ```

   An empty `q` returns `[]`. `size` and `modifiedAt` are as of indexing. Get a file's current details with [Get a file's details](/docs/api/files#get-info).

2. **Check the index.** See each readable root's index.

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/search/status"
   ```

   A successful answer is `HTTP 200` with one entry per root ([IndexStatus](/docs/api/files#object-indexstatus)). `lastIndexedAt` is in Unix milliseconds, or `null` if the root was never indexed.

   ```json
   [
     { "rootId": "…", "rootName": "Team files", "orgId": "…", "fileCount": 1824, "lastIndexedAt": 1763964803000, "indexing": false }
   ]
   ```

   `fileCount` is `null` for a viewer who can read only part of a restricted root.

3. **Rebuild a root's index.**

   ```sh
   jq -n --arg root "$ROOT_ID" '{rootId: $root}' \
     | curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @- "$FILESTOR_BASE_URL/api/search/reindex"
   ```

   An `HTTP 202` response confirms that the server accepted the request.

   ```json
   { "ok": true, "accepted": true, "alreadyRunning": false }
   ```

   `"alreadyRunning": true` means a rebuild of that root was already under way. No second one starts.

4. **Wait for it to finish.** Check the root's `indexing` until it's `false`.

   ```sh
   while [ "$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/search/status" \
     | jq -r --arg id "$ROOT_ID" '.[] | select(.rootId == $id) | .indexing')" = "true" ]; do
     sleep 15
   done
   ```

## Check that it worked

An idle index alone does not prove the rebuild succeeded. Compare `lastIndexedAt` with the value from step 2. Search again for a distinctive word near the start of a recently changed Markdown file. Check that the result opens at its current path.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `200` with `[]` | No visible match yet, or the search was too narrow | Check access and the current path. Try a fresh name search without `rootId` or `path` |
| `503` with `"code": "SEARCH_UNAVAILABLE"` | Search can't run right now | Try again later |
| `403` on rebuild | Your role isn't owner or admin | Ask an owner or admin to rebuild it |
| `404` on rebuild | No root with that ID in the workspace | Check the ID with `GET /api/roots` |
| `403 INSUFFICIENT_SCOPE` | The token lacks `files:read`, or `search:reindex` for a rebuild | Include the missing scope when you [create an API token](/docs/cookbook/api/create-a-token) |
| `indexing` stays `true` for a long time | A large root takes a while. Searches keep using the old index meanwhile | Check `lastIndexedAt` after the rebuild finishes |

## Next

- [Browse and download files](/docs/cookbook/api/browse-and-download)
- [Token use cases](/docs/cookbook/api/token-use-cases)
